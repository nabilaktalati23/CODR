import { describe, expect, it } from 'vitest';
import type { Database, DbContext, Tx } from '../db/database.js';
import type { UserPrincipal } from '../projects/service.js';
import { createStatsService, PERIODS } from './service.js';

/* The approvals counted per bucket (D-41), without a database: the service takes a `Database`, and here it is a recorder that answers with the
   approval times we choose. What PostgreSQL really counts, and who sees which project, is in stats.db.test.ts. */

const NOW = new Date('2026-11-25T12:00:00.000Z');
const HOUR = 3_600_000;
const DAY = 86_400_000;
const principal = (role: UserPrincipal['role'], userId = 'user-1'): UserPrincipal => ({ kind: 'user', sessionId: 's', userId, role, name: 'Ayse', email: 'ayse@atlas.example', company: { id: 'company-1', name: 'Atlas', language: 'tr' } });

type Query = { where: Record<string, unknown>; select: unknown; take: number };
function serviceWith(approvedAt: Date[]) {
  const calls: Array<{ context: DbContext; query: Query }> = [];
  const db: Database = {
    run: async (context, work) =>
      work({
        projectTask: {
          findMany: async (query: Query) => {
            calls.push({ context, query });
            return approvedAt.map((at) => ({ approvedAt: at }));
          },
        },
      } as unknown as Tx),
    close: async () => undefined,
  };
  return { service: createStatsService({ db, now: () => NOW }), calls };
}
const at = (offsetMs: number) => new Date(NOW.getTime() - offsetMs);

describe('approvals: the windows', () => {
  it.each([
    ['day', 24, HOUR],
    ['week', 7, DAY],
    ['month', 30, DAY],
  ] as const)('%s is %d buckets of %d ms, oldest first, each labelled with the END of its interval, the last one being «now»', async (period, count, unit) => {
    const { service } = serviceWith([]);
    const result = await service.approvals(principal('owner'), period);
    expect(result.period).toBe(period);
    expect(result.buckets).toHaveLength(count);
    expect(result.buckets.at(-1)!.at).toBe(NOW.toISOString());
    expect(result.buckets[0]!.at).toBe(at((count - 1) * unit).toISOString());
    for (let i = 1; i < count; i++) expect(Date.parse(result.buckets[i]!.at) - Date.parse(result.buckets[i - 1]!.at)).toBe(unit);
  });

  it('knows exactly these three periods', () => {
    expect([...PERIODS]).toEqual(['day', 'week', 'month']);
  });

  it('with no approvals every bucket is 0, never missing, and the total is 0', async () => {
    const result = await serviceWith([]).service.approvals(principal('owner'), 'week');
    expect(result.buckets.map((b) => b.approved)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(result.total).toBe(0);
  });
});

describe('approvals: which bucket an approval falls into', () => {
  it('an interval is (end − unit, end]: an approval AT «now» is in the newest bucket, one exactly a unit ago already in the one before', async () => {
    const result = await serviceWith([at(0), at(DAY), at(DAY + 1), at(2 * DAY - 1)]).service.approvals(principal('owner'), 'week');
    const counts = result.buckets.map((b) => b.approved);
    expect(counts[6]).toBe(1); // at 0
    expect(counts[5]).toBe(3); // a unit ago exactly, a unit and 1 ms ago, and 2 units minus 1 ms ago
    expect(counts[4]).toBe(0);
    expect(result.total).toBe(4);
  });

  it('the oldest bucket reaches back almost n units; the last millisecond before the window is not counted (the database already left it out)', async () => {
    const inside = at(7 * DAY - 1);
    const result = await serviceWith([inside]).service.approvals(principal('owner'), 'week');
    expect(result.buckets[0]!.approved).toBe(1);
    const outside = await serviceWith([at(7 * DAY), at(30 * DAY)]).service.approvals(principal('owner'), 'week'); // a stand-in database that wrongly returned old rows
    expect(outside.total).toBe(0);
  });

  it('an approval stamped in the future (clock skew) is ignored instead of landing in a wrong bucket', async () => {
    const result = await serviceWith([new Date(NOW.getTime() + 1), new Date(NOW.getTime() + DAY)]).service.approvals(principal('owner'), 'week');
    expect(result.total).toBe(0);
  });

  it('the hourly window of «day» splits the same approvals differently from the daily one of «week»', async () => {
    const stamps = [at(30 * 60_000), at(90 * 60_000), at(26 * HOUR)]; // 30 min, 90 min, 26 h ago
    const day = (await serviceWith(stamps).service.approvals(principal('owner'), 'day')).buckets.map((b) => b.approved);
    expect(day[23]).toBe(1); // within the last hour
    expect(day[22]).toBe(1); // between 1 and 2 hours ago
    expect(day.reduce((a, b) => a + b, 0)).toBe(2); // 26 h ago is beyond 24 hours
    const week = await serviceWith(stamps).service.approvals(principal('owner'), 'week');
    expect(week.buckets[6]!.approved).toBe(2);
    expect(week.buckets[5]!.approved).toBe(1);
    expect(week.total).toBe(3);
  });

  it('the total is always the sum of the buckets', async () => {
    const stamps = Array.from({ length: 40 }, (_, i) => at(i * 5 * HOUR + 7));
    for (const period of PERIODS) {
      const result = await serviceWith(stamps).service.approvals(principal('pm'), period);
      expect(result.total).toBe(result.buckets.reduce((sum, b) => sum + b.approved, 0));
    }
  });
});

describe('approvals: what is asked of the database', () => {
  it('only DONE tasks of ACTIVE projects approved inside the window, in the tenant scope of the person\'s own company, at most 10 000 rows', async () => {
    const { service, calls } = serviceWith([]);
    await service.approvals(principal('owner'), 'month');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.context).toEqual({ scope: 'tenant', companyId: 'company-1' });
    expect(calls[0]!.query.where).toEqual({
      project: { status: 'active' },
      status: 'done',
      approvedAt: { gt: new Date(NOW.getTime() - 30 * DAY), lte: NOW },
    });
    expect(calls[0]!.query.select).toEqual({ approvedAt: true });
    expect(calls[0]!.query.take).toBe(10_000);
  });

  it('a non-Owner sees only the projects they manage or belong to (the same scope as the overview); the Owner sees all', async () => {
    const owner = serviceWith([]);
    await owner.service.approvals(principal('owner'), 'week');
    expect(owner.calls[0]!.query.where.project).toEqual({ status: 'active' });

    for (const role of ['pm', 'developer'] as const) {
      const person = serviceWith([]);
      await person.service.approvals(principal(role, 'user-9'), 'week');
      expect(person.calls[0]!.query.where.project, role).toEqual({ status: 'active', OR: [{ managerId: 'user-9' }, { members: { some: { userId: 'user-9' } } }] });
    }
  });
});
