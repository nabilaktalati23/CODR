import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hashToken } from '../auth/tokens.js';
import { ApiHttpError } from '../http/errors.js';
import { LINK_SELECT, LIST_LIMIT, reviewUrl, stateOf, translate, viewOf } from './reviewLinkService.js';
import { recordReviewAudit, revokeOpenLinksCreatedBy } from './reviewLinkRevocation.js';
import { COMPANY_A, DAY, DB_CLOCK, ORIGIN, P1, P2, PB, R1, R1_DRAFT, R2, RB, USERS, principal, uid, world, type Row, type Who } from './reviewLinkTestkit.js';

/* RC-2, phase 2: the review-link service WITHOUT a database. `world()` (reviewLinkTestkit.ts) is a small stand-in for the parts of PostgreSQL the service relies on: row-level security by company,
   the transaction (a throw puts everything back), the lock, the database clock, the partial unique index and the rules of the trigger `enforce_review_link_rules`.
   It proves the service's logic (who may, in what order, what it writes, what it never shows); it does NOT prove PostgreSQL: simultaneous requests and the real error
   texts are for the database tests of phase 4. */

async function failure(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error('the call succeeded, a refusal was expected');
}
async function refusal(run: () => Promise<unknown>) {
  const error = await failure(run);
  if (!(error instanceof ApiHttpError)) throw error;
  return { status: error.status, code: error.code, fields: error.fields };
}
const tokenOf = (url: string) => url.split('#token=')[1]!;
const NOT_FOUND = { status: 404, code: 'not_found', fields: undefined };
const FORBIDDEN = { status: 403, code: 'forbidden', fields: undefined };
const bad = (field: string, code: string) => ({ status: 400, code: 'validation_failed', fields: [{ field, code }] });

afterEach(() => vi.useRealTimers());

describe('the state of a link is judged with the database clock', () => {
  const link = { revokedAt: null, decidedAt: null, expiresAt: new Date('2030-01-08T00:00:00.000Z') };
  it('open while expires_at is still ahead, expired from that very instant on (the test the public page makes)', () => {
    expect(stateOf(link, new Date('2030-01-07T23:59:59.999Z'))).toBe('open');
    expect(stateOf(link, new Date('2030-01-08T00:00:00.000Z'))).toBe('expired');
    expect(stateOf(link, new Date('2031-01-01T00:00:00.000Z'))).toBe('expired');
  });
  it('a decision or a revocation wins over the clock, and a decision over a revocation', () => {
    const late = new Date('2031-01-01T00:00:00.000Z');
    expect(stateOf({ ...link, revokedAt: new Date('2030-01-02T00:00:00Z') }, late)).toBe('revoked');
    expect(stateOf({ ...link, decidedAt: new Date('2030-01-02T00:00:00Z') }, late)).toBe('decided');
    expect(stateOf({ ...link, decidedAt: new Date('2030-01-02T00:00:00Z'), revokedAt: new Date('2030-01-03T00:00:00Z') }, late)).toBe('decided');
  });
});

describe('what a link looks like to the team', () => {
  const row = {
    id: uid(1), createdAt: new Date('2030-01-01T00:00:00Z'), expiresAt: new Date('2030-01-08T00:00:00Z'), revokedAt: null, decision: null, decidedAt: null, clientName: null, clientComment: null,
    createdBy: { id: USERS.manager.id, name: 'Mia Manager' }, revokedBy: null,
  };
  it('is built field by field, so a hash or an id of the company that a row happens to carry can never reach an answer', () => {
    const leaky = { ...row, tokenHash: new Uint8Array(32).fill(7), token_hash: 'ab'.repeat(32), companyId: COMPANY_A, projectId: P1, releaseId: R1, token: 'T'.repeat(43) };
    const view = viewOf(leaky as never, DB_CLOCK);
    expect(Object.keys(view).sort()).toEqual(['clientComment', 'clientName', 'createdAt', 'createdBy', 'decidedAt', 'decision', 'expiresAt', 'id', 'revokedAt', 'revokedBy', 'state']);
    expect(JSON.stringify(view)).not.toMatch(/token|hash|companyId|projectId|releaseId|TTTT/i);
    expect(view).toMatchObject({ state: 'open', createdAt: '2030-01-01T00:00:00.000Z', expiresAt: '2030-01-08T00:00:00.000Z', revokedBy: null });
  });
  it('the columns a read asks for never include the token hash, nor the ids of company, project and release', () => {
    expect(Object.keys(LINK_SELECT)).not.toContain('tokenHash');
    for (const hidden of ['tokenHash', 'companyId', 'projectId', 'releaseId', 'createdById', 'revokedById']) expect(Object.keys(LINK_SELECT)).not.toContain(hidden);
  });
  it('the link to give the person is the origin, «/review» and the token after «#» (never in the query string)', () => {
    expect(reviewUrl(ORIGIN, 'abc')).toBe('http://localhost:5173/review#token=abc');
    expect(reviewUrl('https://app.codr.example', 'abc')).not.toMatch(/\?/);
  });
});

describe('translating the database\'s own answers', () => {
  const pg = (message: string) => new Error(`Invalid \`tx.reviewLink.create()\` invocation in /srv/x.ts:1:1\n\n  throw invalid('project', 'release_closed'); // another rule's words in OUR source\n\nMessage: \`${message}\``);
  it.each([
    ['release_not_published', bad('release', 'not_published')],
    ['release_decided', bad('release', 'decided')],
    ['release_closed', bad('project', 'release_closed')],
    ['review_link_creator_not_allowed', FORBIDDEN],
    ['review_link_immutable', bad('link', 'already_decided')],
  ])('%s', async (message, expected) => {
    expect(await refusal(async () => translate(pg(message)))).toEqual(expected);
  });
  it('reads only the database\'s part of a long message, never the words of our own source around it', async () => {
    // «release_closed» is written in the source lines of this message; the database said something else
    expect(await refusal(async () => translate(pg('review_link_creator_not_allowed')))).toEqual(FORBIDDEN);
  });
  it('passes an answer written for the client through unchanged', async () => {
    const own = new ApiHttpError(404, 'not_found', 'Not found.');
    expect(await failure(async () => translate(own))).toBe(own);
  });
  it.each([
    ['a second open link after the lock (the unique index)', new Error('Unique constraint failed on the constraint: `review_links_one_open_per_release`')],
    ['a row-level-security refusal', new Error('Message: `new row violates row-level security policy for table "review_links"`')],
    ['a transition the service never asks for', new Error('Message: `review_link_transition_invalid`')],
    ['a plain failure', new Error('connect ECONNREFUSED')],
  ])('does NOT translate %s: it is a bug and surfaces as one', async (_name, error) => {
    expect(await failure(async () => translate(error))).toBe(error);
  });
});

describe('creating a link', () => {
  it('the Owner of the company creates one for any project of it, without being its manager; the person and the company come from the session', async () => {
    const w = world();
    const { link, url } = await w.service.create(principal('owner'), P1, R1, { days: 7 });
    expect(url).toMatch(/^http:\/\/localhost:5173\/review#token=[A-Za-z0-9_-]{43}$/);
    expect(link).toMatchObject({ state: 'open', createdBy: { id: USERS.owner.id, name: 'Owen Owner' }, revokedAt: null, decision: null });
    const stored = w.state.links.at(-1)!;
    expect(stored).toMatchObject({ companyId: COMPANY_A, projectId: P1, releaseId: R1, createdById: USERS.owner.id });
    expect(hashToken(tokenOf(url))).toEqual(stored.tokenHash);
  });

  it('the project\'s manager creates one too', async () => {
    const w = world();
    const { link } = await w.service.create(principal('manager'), P1, R1, { days: 3 });
    expect(link.createdBy.id).toBe(USERS.manager.id);
    expect(w.open(R1)).toHaveLength(1);
  });

  it.each([[3], [7], [14]])('ends %j days after the DATABASE clock, whatever the application clock says', async (days) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('1999-01-01T00:00:00Z')); // the application's clock is 31 years behind
    const w = world();
    const { link } = await w.service.create(principal('owner'), P1, R1, { days: days as 3 | 7 | 14 });
    expect(link.expiresAt).toBe(new Date(DB_CLOCK.getTime() + days * DAY).toISOString());
    expect(link.state).toBe('open');
    expect(w.calls).toContain('clock+expiry');
  });

  it('takes the lock on the release before it reads or writes any link', async () => {
    const w = world();
    await w.service.create(principal('owner'), P1, R1, { days: 7 });
    const lock = w.calls.indexOf('lock');
    expect(lock).toBeGreaterThan(-1);
    expect(w.calls.slice(0, lock).filter((c) => c.startsWith('reviewLink.'))).toEqual([]);
    expect(w.calls.indexOf('reviewLink.create')).toBeGreaterThan(lock);
  });

  it('each call makes a new token, and nothing but its hash is kept', async () => {
    const w = world();
    const first = await w.service.create(principal('owner'), P1, R1, { days: 7 });
    const second = await w.service.create(principal('owner'), P1, R1, { days: 7 });
    expect(tokenOf(first.url)).not.toBe(tokenOf(second.url));
    expect(JSON.stringify(w.state)).not.toContain(tokenOf(first.url));
    expect(JSON.stringify(w.state)).not.toContain(tokenOf(second.url));
  });

  describe('who may', () => {
    const cases: Array<[string, Who, string, string, unknown]> = [
      ['a PM who is a member of the project but not its manager', 'pm', P1, R1, FORBIDDEN],
      ['a developer of the project', 'dev', P1, R1, FORBIDDEN],
      ['a developer who is not in the project (the project does not exist for them)', 'outsider', P1, R1, NOT_FOUND],
      ['the Owner of ANOTHER company', 'ownerB', P1, R1, NOT_FOUND],
      ['the manager of ANOTHER company', 'managerB', P1, R1, NOT_FOUND],
      ['the manager of P1 on P2 (another project of the same company, where they are nothing)', 'manager', P2, R2, NOT_FOUND],
      ['the manager of P1 with a release of P2 in the path of P1 (IDOR)', 'manager', P1, R2, NOT_FOUND],
      ['the Owner with a release of ANOTHER company', 'owner', P1, RB, NOT_FOUND],
      ['the Owner with a project of ANOTHER company', 'owner', PB, RB, NOT_FOUND],
      ['an unknown release', 'owner', P1, uid(999), NOT_FOUND],
      ['an id that is not even an id', 'owner', P1, 'not-an-id', NOT_FOUND],
    ];
    it.each(cases)('refuses %s, and writes nothing, not even the lock', async (_name, who, project, release, expected) => {
      const w = world();
      w.addLink({ releaseId: R1 });
      const before = w.snapshot();
      expect(await refusal(() => w.service.create(principal(who), project, release, { days: 7 }))).toEqual(expected);
      expect(w.snapshot()).toBe(before);
      expect(w.calls).not.toContain('lock');
      expect(w.calls).not.toContain('reviewLink.create');
    });
  });

  it('refuses a draft release, a project that is archived and a release that already has a decision; the open link is untouched', async () => {
    const w = world();
    const live = w.addLink({ releaseId: R1 });
    const before = w.snapshot();
    expect(await refusal(() => w.service.create(principal('manager'), P1, R1_DRAFT, { days: 7 }))).toEqual(bad('release', 'not_published'));
    w.projects.get(P1)!.status = 'archived';
    expect(await refusal(() => w.service.create(principal('manager'), P1, R1, { days: 7 }))).toEqual(bad('project', 'release_closed'));
    w.projects.get(P1)!.status = 'active';
    expect(w.snapshot()).toBe(before);
    live.decidedAt = new Date(DB_CLOCK.getTime() - 1000);
    live.decision = 'approved';
    const decided = w.snapshot();
    expect(await refusal(() => w.service.create(principal('manager'), P1, R1, { days: 7 }))).toEqual(bad('release', 'decided'));
    expect(w.snapshot()).toBe(decided);
  });

  describe('replacing the open link', () => {
    it('revokes the previous one, in the name of the person who creates, with the database clock, and records «replaced» then «created» (never «revoked»)', async () => {
      const w = world();
      const old = w.addLink({ releaseId: R1 });
      const { link } = await w.service.create(principal('owner'), P1, R1, { days: 7 });
      expect(old.revokedAt).toEqual(DB_CLOCK);
      expect(old.revokedById).toBe(USERS.owner.id);
      expect(w.open(R1).map((l) => l.id)).toEqual([link.id]);
      expect(w.state.audit.map((a) => a.action)).toEqual(['review_link.replaced', 'review_link.created']);
      expect(w.state.audit[0]).toMatchObject({ actorKind: 'user', actorId: USERS.owner.id, companyId: COMPANY_A, targetKind: 'project', targetId: P1, details: { releaseId: R1, oldLinkId: old.id, newLinkId: link.id } });
      expect(w.state.audit[1]).toMatchObject({ details: { releaseId: R1, linkId: link.id, days: 7 } });
    });

    it('also revokes an EXPIRED link that nobody revoked: it still holds the «one open link» index', async () => {
      const w = world();
      const expired = w.addLink({ releaseId: R1, createdAt: new Date(DB_CLOCK.getTime() - 9 * DAY), expiresAt: new Date(DB_CLOCK.getTime() - 2 * DAY) });
      expect(stateOf(expired, DB_CLOCK)).toBe('expired');
      const { link } = await w.service.create(principal('manager'), P1, R1, { days: 14 });
      expect(expired.revokedAt).toEqual(DB_CLOCK);
      expect(w.open(R1).map((l) => l.id)).toEqual([link.id]);
      expect(w.state.audit.map((a) => a.action)).toEqual(['review_link.replaced', 'review_link.created']);
    });

    it('leaves a link that is already revoked alone and records only «created»', async () => {
      const w = world();
      const gone = w.addLink({ releaseId: R1, revokedAt: new Date(DB_CLOCK.getTime() - DAY), revokedById: USERS.owner.id });
      await w.service.create(principal('manager'), P1, R1, { days: 7 });
      expect(gone.revokedById).toBe(USERS.owner.id);
      expect(w.state.audit.map((a) => a.action)).toEqual(['review_link.created']);
    });

    it('is all or nothing: if anything fails after the old link was revoked, the old link is still open and nothing new exists (C2)', async () => {
      for (const failing of ['reviewLink.create', 'auditLog.create']) {
        const w = world();
        const old = w.addLink({ releaseId: R1 });
        const before = w.snapshot();
        w.before(failing, () => {
          throw new Error(`injected failure at ${failing}`);
        });
        const error = await failure(() => w.service.create(principal('owner'), P1, R1, { days: 7 }));
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toBe(`injected failure at ${failing}`);
        expect(w.snapshot()).toBe(before);
        expect(old.revokedAt).toBeNull();
        expect(w.open(R1)).toHaveLength(1);
      }
    });

    it('the client decides on the old link between the check and the revocation (C6): the database refuses the new link, the request answers «decided», and nothing it wrote stays', async () => {
      const w = world();
      const old = w.addLink({ releaseId: R1 });
      w.before('reviewLink.updateMany', () => {
        old.decidedAt = new Date(DB_CLOCK.getTime() - 1); // the other transaction committed first
        old.decision = 'approved';
        old.clientName = 'Ayşe';
      });
      expect(await refusal(() => w.service.create(principal('owner'), P1, R1, { days: 7 }))).toEqual(bad('release', 'decided'));
      expect(w.state.links).toEqual([old]);
      expect(old.revokedAt).toBeNull();
      expect(w.state.audit).toEqual([]);
    });

    it('a second open link that slips past the lock is a BUG: it surfaces as one (not a 4xx), and what this request wrote is put back', async () => {
      const w = world();
      const old = w.addLink({ releaseId: R1 });
      let intruder: Row | undefined;
      w.before('reviewLink.create', () => {
        intruder = w.addLink({ releaseId: R1 }); // another transaction's row, committed after the old link was revoked here
      });
      const error = await failure(() => w.service.create(principal('owner'), P1, R1, { days: 7 }));
      expect(error).not.toBeInstanceOf(ApiHttpError);
      expect((error as Error).message).toMatch(/review_links_one_open_per_release/);
      expect(old.revokedAt).toBeNull();
      expect(w.state.links).toEqual([old, intruder]);
      expect(w.state.audit).toEqual([]);
    });
  });
});

describe('revoking a link', () => {
  it('the Owner, or the manager, revokes an open link: the person is the session\'s, the time is the database\'s, and it is recorded once', async () => {
    for (const who of ['owner', 'manager'] as const) {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('1999-01-01T00:00:00Z'));
      const w = world();
      const live = w.addLink({ releaseId: R1 });
      const { link } = await w.service.revoke(principal(who), P1, R1, live.id);
      expect(link).toMatchObject({ id: live.id, state: 'revoked', revokedAt: DB_CLOCK.toISOString(), revokedBy: { id: USERS[who].id } });
      expect(live.revokedById).toBe(USERS[who].id);
      expect(w.state.audit).toHaveLength(1);
      expect(w.state.audit[0]).toMatchObject({ action: 'review_link.revoked', actorKind: 'user', actorId: USERS[who].id, companyId: COMPANY_A, targetKind: 'project', targetId: P1, details: { releaseId: R1, linkId: live.id, reason: 'manual', at: DB_CLOCK.toISOString() } });
      vi.useRealTimers();
    }
  });

  it('is idempotent: a second revocation answers the same link, writes nothing and records nothing, and the first person stays the one who revoked it', async () => {
    const w = world();
    const live = w.addLink({ releaseId: R1 });
    const first = await w.service.revoke(principal('manager'), P1, R1, live.id);
    const after = w.snapshot();
    const writes = () => w.calls.filter((c) => c === 'reviewLink.updateMany' || c === 'auditLog.create').length;
    const writesBefore = writes();
    const second = await w.service.revoke(principal('owner'), P1, R1, live.id);
    expect(writes()).toBe(writesBefore); // not even an attempt to write
    expect(second).toEqual(first);
    expect(live.revokedById).toBe(USERS.manager.id);
    expect(w.snapshot()).toBe(after);
    expect(w.state.audit).toHaveLength(1);
  });

  it('revokes an expired link that is still open in the table, gracefully (it stops holding the index)', async () => {
    const w = world();
    const expired = w.addLink({ releaseId: R1, createdAt: new Date(DB_CLOCK.getTime() - 9 * DAY), expiresAt: new Date(DB_CLOCK.getTime() - 2 * DAY) });
    const { link } = await w.service.revoke(principal('owner'), P1, R1, expired.id);
    expect(link.state).toBe('revoked');
    expect(w.open(R1)).toHaveLength(0);
    expect(w.state.audit.map((a) => a.action)).toEqual(['review_link.revoked']);
  });

  it('cannot revoke a decision: the client\'s answer stands, and nothing is written', async () => {
    const w = world();
    const decided = w.addLink({ releaseId: R1, decidedAt: new Date(DB_CLOCK.getTime() - 1000), decision: 'rejected', clientName: 'Ayşe' });
    const before = w.snapshot();
    expect(await refusal(() => w.service.revoke(principal('owner'), P1, R1, decided.id))).toEqual(bad('link', 'already_decided'));
    expect(w.snapshot()).toBe(before);
  });

  it('an archived project may still have its links revoked (a safety action)', async () => {
    const w = world();
    const live = w.addLink({ releaseId: R1 });
    w.projects.get(P1)!.status = 'archived';
    expect((await w.service.revoke(principal('manager'), P1, R1, live.id)).link.state).toBe('revoked');
  });

  describe('who may', () => {
    const cases: Array<[string, Who, string, string, 'link' | 'other-release-link' | 'other-project-link' | 'other-company-link' | 'unknown' | 'not-an-id', unknown]> = [
      ['a PM who is a member of the project but not its manager', 'pm', P1, R1, 'link', FORBIDDEN],
      ['a developer of the project', 'dev', P1, R1, 'link', FORBIDDEN],
      ['a developer outside the project', 'outsider', P1, R1, 'link', NOT_FOUND],
      ['the Owner of another company', 'ownerB', P1, R1, 'link', NOT_FOUND],
      ['the Owner of another company, in their own project and release, with the id of a link of company A', 'ownerB', PB, RB, 'link', NOT_FOUND],
      ['the manager of P2 on a link of P1, through the path of P1 (a member, not the manager)', 'pm', P1, R1, 'link', FORBIDDEN],
      ['the manager of P2 on a link of P1, through the path of P2 (IDOR across projects)', 'pm', P2, R2, 'link', NOT_FOUND],
      ['the Owner with the id of a link of ANOTHER release', 'owner', P1, R1, 'other-release-link', NOT_FOUND],
      ['the Owner with the id of a link of ANOTHER project in the path of this one', 'owner', P1, R1, 'other-project-link', NOT_FOUND],
      ['the Owner with the id of a link of ANOTHER company', 'owner', P1, R1, 'other-company-link', NOT_FOUND],
      ['the Owner with an unknown link id', 'owner', P1, R1, 'unknown', NOT_FOUND],
      ['the Owner with something that is not an id', 'owner', P1, R1, 'not-an-id', NOT_FOUND],
    ];
    it.each(cases)('refuses %s, and writes nothing', async (_name, who, project, release, which, expected) => {
      const w = world();
      const sibling = w.addLink({ releaseId: R1 });
      const otherRelease = w.addLink({ releaseId: R1_DRAFT });
      const otherProject = w.addLink({ releaseId: R2 });
      const otherCompany = w.addLink({ releaseId: RB });
      const id = { link: sibling.id, 'other-release-link': otherRelease.id, 'other-project-link': otherProject.id, 'other-company-link': otherCompany.id, unknown: uid(999), 'not-an-id': 'not-an-id' }[which];
      const before = w.snapshot();
      expect(await refusal(() => w.service.revoke(principal(who), project, release, id))).toEqual(expected);
      expect(w.snapshot()).toBe(before);
      expect(w.calls).not.toContain('reviewLink.updateMany');
    });
  });

  it('asks nobody who revokes: the service takes no such argument, and an extra one is ignored', async () => {
    const w = world();
    const live = w.addLink({ releaseId: R1 });
    expect(w.service.revoke.length).toBe(4);
    await (w.service.revoke as unknown as (...args: unknown[]) => Promise<unknown>)(principal('manager'), P1, R1, live.id, { revokedById: USERS.dev.id, revokedAt: '1999-01-01' });
    expect(live.revokedById).toBe(USERS.manager.id);
    expect(live.revokedAt).toEqual(DB_CLOCK);
  });

  it('a decision that lands between the read and the write: «decided», no revocation, nothing recorded', async () => {
    const w = world();
    const live = w.addLink({ releaseId: R1 });
    w.before('reviewLink.updateMany', () => {
      live.decidedAt = new Date(DB_CLOCK.getTime() - 5);
      live.decision = 'approved';
      live.clientName = 'Ayşe';
    });
    expect(await refusal(() => w.service.revoke(principal('owner'), P1, R1, live.id))).toEqual(bad('link', 'already_decided'));
    expect(live.revokedAt).toBeNull();
    expect(w.state.audit).toEqual([]);
  });

  it('somebody else revokes it between the read and the write: the answer is the link as it is, recorded once (by the other request, not here)', async () => {
    const w = world();
    const live = w.addLink({ releaseId: R1 });
    w.before('reviewLink.updateMany', () => {
      live.revokedAt = new Date(DB_CLOCK.getTime() - 5);
      live.revokedById = USERS.manager.id;
    });
    const { link } = await w.service.revoke(principal('owner'), P1, R1, live.id);
    expect(link).toMatchObject({ state: 'revoked', revokedBy: { id: USERS.manager.id } });
    expect(w.state.audit).toEqual([]);
  });
});

describe('listing the links of a release', () => {
  it('shows the Owner and the manager every link, newest first, with the state judged by the database clock and the client\'s answer on a decided one', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('1999-01-01T00:00:00Z'));
    const w = world();
    const t = (days: number) => new Date(DB_CLOCK.getTime() + days * DAY);
    const decided = w.addLink({ releaseId: R1, createdAt: t(-40), expiresAt: t(-33), decidedAt: t(-35), decision: 'revision_requested', clientName: 'Ayşe', clientComment: 'Logo daha büyük olsun' });
    const revoked = w.addLink({ releaseId: R1, createdAt: t(-30), expiresAt: t(-23), revokedAt: t(-25), revokedById: USERS.owner.id });
    const expired = w.addLink({ releaseId: R1, createdAt: t(-20), expiresAt: t(-13) });
    const live = w.addLink({ releaseId: R1, createdAt: t(-1), expiresAt: t(6) });
    for (const who of ['owner', 'manager'] as const) {
      const { links } = await w.service.list(principal(who), P1, R1);
      expect(links.map((l) => [l.id, l.state])).toEqual([[live.id, 'open'], [expired.id, 'expired'], [revoked.id, 'revoked'], [decided.id, 'decided']]);
      expect(links[3]).toMatchObject({ decision: 'revision_requested', clientName: 'Ayşe', clientComment: 'Logo daha büyük olsun', createdBy: { id: USERS.manager.id } });
    }
  });

  it('shows nothing of the release to a PM who is not the manager, or to a developer (403), nor to anybody who does not see the project (404)', async () => {
    const w = world();
    w.addLink({ releaseId: R1 });
    expect(await refusal(() => w.service.list(principal('pm'), P1, R1))).toEqual(FORBIDDEN);
    expect(await refusal(() => w.service.list(principal('dev'), P1, R1))).toEqual(FORBIDDEN);
    expect(await refusal(() => w.service.list(principal('outsider'), P1, R1))).toEqual(NOT_FOUND);
    expect(await refusal(() => w.service.list(principal('ownerB'), P1, R1))).toEqual(NOT_FOUND);
    expect(await refusal(() => w.service.list(principal('owner'), P1, R2))).toEqual(NOT_FOUND);
    expect(await refusal(() => w.service.list(principal('manager'), P2, R2))).toEqual(NOT_FOUND);
  });

  it('is an empty list for a release with no link, bounded, and every column it asks for is named (never the hash)', async () => {
    const w = world();
    expect(await w.service.list(principal('owner'), P1, R1)).toEqual({ links: [] });
    for (let i = 0; i < LIST_LIMIT + 5; i += 1) w.addLink({ releaseId: R1, revokedAt: new Date(DB_CLOCK.getTime() - 1000), revokedById: USERS.owner.id });
    expect((await w.service.list(principal('owner'), P1, R1)).links).toHaveLength(LIST_LIMIT);
    expect(w.selects.length).toBeGreaterThan(0);
    for (const { select } of w.selects) expect(Object.keys(select)).not.toContain('tokenHash');
  });
});

describe('what never leaks', () => {
  it('the token is in the answer of the creation, once, and nowhere else: not in the audit, not in any later answer, not in what was sent to the database; the hash neither', async () => {
    const w = world();
    const created = await w.service.create(principal('owner'), P1, R1, { days: 7 });
    const token = tokenOf(created.url);
    const stored = w.state.links.at(-1)!;
    const forms = [token, hashToken(token), stored.tokenHash].flatMap((v) => (typeof v === 'string' ? [v] : [Buffer.from(v).toString('hex'), Buffer.from(v).toString('base64'), Buffer.from(v).toString('base64url')]));
    const later = [await w.service.list(principal('owner'), P1, R1), await w.service.revoke(principal('owner'), P1, R1, created.link.id), await w.service.revoke(principal('owner'), P1, R1, created.link.id)];
    const everywhere = JSON.stringify({ audit: w.state.audit, link: created.link, later, selects: w.selects });
    for (const form of forms) expect(everywhere).not.toContain(form);
    expect(created.url.split(token)).toHaveLength(2);
    for (const entry of w.state.audit) expect(Object.keys(entry.details as object).join(' ')).not.toMatch(/token|hash/i);
    expect(JSON.stringify(created.link)).not.toMatch(/token|hash/i);
  });

  it('a failure never carries the token: the message of a refused or failed creation holds none', async () => {
    const w = world();
    w.before('auditLog.create', () => {
      throw new Error('injected failure');
    });
    const error = (await failure(() => w.service.create(principal('owner'), P1, R1, { days: 7 }))) as Error;
    expect(error.message).toBe('injected failure');
    expect(JSON.stringify(w.state)).not.toMatch(/[A-Za-z0-9_-]{43}/);
  });

  it('an audit entry refuses a token or a hash as a key, and holds only plain values', async () => {
    const w = world();
    for (const key of ['token', 'tokenHash', 'token_hash', 'rawToken', 'urlToken', 'hash', 'sha256Hash']) {
      await expect(recordReviewAudit(w.tx as never, { userId: USERS.owner.id, companyId: COMPANY_A }, 'review_link.created', P1, { [key]: 'x' })).rejects.toThrow('never carries a token or a hash');
    }
    expect(w.state.audit).toEqual([]);
  });
});

describe('losing the person who made the links (the helper the member and project services will call in their own transaction)', () => {
  const t = (days: number) => new Date(DB_CLOCK.getTime() + days * DAY);

  it('revokes every open link of that person in the company, expired ones included, and nobody else\'s, nor decided or already revoked ones', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('1999-01-01T00:00:00Z'));
    const w = world();
    const mine1 = w.addLink({ releaseId: R1, createdById: USERS.manager.id });
    const mine2 = w.addLink({ releaseId: R2, createdById: USERS.manager.id, createdAt: t(-9), expiresAt: t(-2) });
    const owners = w.addLink({ releaseId: R1_DRAFT, createdById: USERS.owner.id });
    const decided = w.addLink({ releaseId: R1, createdById: USERS.manager.id, decidedAt: t(-1), decision: 'approved', clientName: 'A' });
    const gone = w.addLink({ releaseId: R1, createdById: USERS.manager.id, revokedAt: t(-3), revokedById: USERS.owner.id });
    const others = w.addLink({ releaseId: RB, createdById: USERS.managerB.id });
    const count = await w.db.run({ scope: 'tenant', companyId: COMPANY_A }, (tx) => revokeOpenLinksCreatedBy(tx, { companyId: COMPANY_A, createdById: USERS.manager.id, actorId: USERS.owner.id, reason: 'creator_disabled' }));
    expect(count).toBe(2);
    for (const l of [mine1, mine2]) expect([l.revokedAt, l.revokedById]).toEqual([DB_CLOCK, USERS.owner.id]);
    expect(owners.revokedAt).toBeNull();
    expect(decided.revokedAt).toBeNull();
    expect(gone.revokedById).toBe(USERS.owner.id);
    expect(others.revokedAt).toBeNull();
    expect(w.state.audit).toHaveLength(2);
    for (const entry of w.state.audit) expect(entry).toMatchObject({ action: 'review_link.revoked', actorKind: 'user', actorId: USERS.owner.id, companyId: COMPANY_A, details: { reason: 'creator_disabled', at: DB_CLOCK.toISOString() } });
  });

  it('with a project, revokes only the links of THAT project (a person who left one team)', async () => {
    const w = world();
    const inP1 = w.addLink({ releaseId: R1, createdById: USERS.pm.id });
    const inP2 = w.addLink({ releaseId: R2, createdById: USERS.pm.id });
    const count = await w.db.run({ scope: 'tenant', companyId: COMPANY_A }, (tx) => revokeOpenLinksCreatedBy(tx, { companyId: COMPANY_A, createdById: USERS.pm.id, projectId: P1, actorId: USERS.owner.id, reason: 'creator_removed_from_project' }));
    expect(count).toBe(1);
    expect(inP1.revokedAt).toEqual(DB_CLOCK);
    expect(inP2.revokedAt).toBeNull();
    expect(w.state.audit[0]).toMatchObject({ targetId: P1, details: { reason: 'creator_removed_from_project', linkId: inP1.id } });
  });

  it('does nothing, and asks nothing of the clock, when there is nothing to revoke; and never reaches into another company', async () => {
    const w = world();
    const theirs = w.addLink({ releaseId: RB, createdById: USERS.managerB.id });
    const none = await w.db.run({ scope: 'tenant', companyId: COMPANY_A }, (tx) => revokeOpenLinksCreatedBy(tx, { companyId: COMPANY_A, createdById: USERS.managerB.id, actorId: USERS.owner.id, reason: 'creator_disabled' }));
    expect(none).toBe(0);
    expect(w.calls).not.toContain('clock');
    expect(theirs.revokedAt).toBeNull();
  });

  it('a link that was revoked a moment ago is not revoked, nor recorded, twice', async () => {
    const w = world();
    const mine = w.addLink({ releaseId: R1, createdById: USERS.manager.id });
    w.before('reviewLink.updateMany', () => {
      mine.revokedAt = new Date(DB_CLOCK.getTime() - 5);
      mine.revokedById = USERS.owner.id;
    });
    const count = await w.db.run({ scope: 'tenant', companyId: COMPANY_A }, (tx) => revokeOpenLinksCreatedBy(tx, { companyId: COMPANY_A, createdById: USERS.manager.id, actorId: USERS.owner.id, reason: 'creator_disabled' }));
    expect(count).toBe(0);
    expect(w.state.audit).toEqual([]);
  });
});

describe('what the source itself must not do', () => {
  const read = (name: string) => readFileSync(fileURLToPath(new URL(name, import.meta.url)), 'utf8');
  const code = (name: string) => read(name).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const FILES = ['./reviewLinkService.ts', './reviewLinkRevocation.ts'];

  it.each(FILES)('%s never reads the application\'s clock and never prints', (file) => {
    const source = code(file);
    expect(source).not.toMatch(/\bnew Date\b|\bDate\.now\b|\bperformance\.now\b|\bnow\s*\(|\bconsole\./);
    expect(source).not.toMatch(/\btoken_hash\b/);
  });

  it('the database clock is read with clock_timestamp(), and the lock is the one the plan names', () => {
    expect(code('./reviewLinkRevocation.ts').match(/clock_timestamp\(\)/g)).toHaveLength(2);
    expect(code('./reviewLinkService.ts')).toContain('FOR NO KEY UPDATE');
  });

  it('the leaf module imports neither the member service, the project service, the release service nor the review-link service (no import cycle)', () => {
    const imports = [...code('./reviewLinkRevocation.ts').matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    expect(imports.sort()).toEqual(['../db/database.js', '../generated/prisma/client.js']);
  });

  it('no request field decides the person or the time: the service functions take no such argument', () => {
    const source = code('./reviewLinkService.ts');
    expect(source).not.toMatch(/revokedById:\s*(input|body|request|params)/);
    expect(source.match(/revokedById:\s*principal\.userId/g)).toHaveLength(2);
    expect(source.match(/createdById:\s*principal\.userId/g)).toHaveLength(1);
  });
});
