import { setCsrfToken, setFetchForTests, type Company, type Session } from '../api';

/* A scripted «server» for screen tests: the REAL api client runs unchanged (paths, headers, errors); only the network is replaced.
   Handlers are keyed «METHOD /path». An unknown request answers 404 so a test cannot silently call something it did not expect. */

export type FakeRequest = { method: string; path: string; query: URLSearchParams; body: unknown; headers: Headers };
export type FakeHandler = (request: FakeRequest) => Response | Promise<Response>;

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
export const apiError = (status: number, code: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  json({ error: { code, message: `server says ${code}`, ...extra } }, status, headers);

export const PLATFORM_ADMIN: Session = { kind: 'platform_admin', admin: { id: 'admin-1', name: 'Tester', email: 'boss@platform.example' } };
export const COMPANY_OWNER: Session = { kind: 'user', user: { id: 'u-1', name: 'Ayşe Tan', email: 'ayse@atlas.example', role: 'owner' }, company: { id: 'c-1', name: 'Atlas', language: 'tr' } };
export const OVERVIEW = { companies: { total: 5, active: 2, frozen: 1, expired: 2 }, seats: { used: 9, capacity: 20 }, ownersNotActivated: 1, endingSoon: [{ id: 'c-1', name: 'Atlas Yazılım', subscriptionEnd: '2026-11-12', daysLeft: 5 }, { id: 'c-2', name: 'Bora Dijital', subscriptionEnd: '2026-11-30', daysLeft: 23 }] };
export const company = (over: Partial<Company> & { name: string }): Company => ({
  id: `id-${over.name}`,
  status: 'active',
  subscriptionStart: '2026-01-01',
  subscriptionEnd: '2027-01-01',
  seatCap: 10,
  seatsUsed: 3,
  owner: { name: `Sahip ${over.name}`, email: `sahip@${over.name.toLowerCase().replace(/[^a-z]/g, '')}.example`, state: 'active' },
  language: 'tr',
  statusReason: null,
  statusChangedAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
});
export const withToken = (session: Session, csrfToken = 'csrf-for-tests') => ({ ...session, csrfToken });

export type FakeApi = { calls: FakeRequest[]; on: (route: string, handler: FakeHandler) => void; count: (route: string) => number };

/** The company home page asks for its figures as soon as it opens; a test that is about something else gets an empty company. */
export const EMPTY_OVERVIEW = {
  projects: { active: 0, overdue: 0 },
  tasks: { total: 0, todo: 0, inProgress: 0, inReview: 0, done: 0, percent: null },
  areas: (['fe', 'be', 'db', 'ts'] as const).map((area) => ({ area, total: 0, done: 0, percent: null })),
  review: { waiting: 0, oldestSince: null },
  overdue: [],
  health: [],
  activity: [],
  mine: { open: 0, inReview: 0, returned: 0 },
  week: { approved: 0, approvedBefore: 0 },
};
const DEFAULTS: Record<string, FakeHandler> = {
  'GET /overview': () => json(EMPTY_OVERVIEW),
  'GET /review-queue': () => json({ items: [] }),
  'GET /my/tasks': () => json({ tasks: [] }),
};

export function installFakeApi(handlers: Record<string, FakeHandler> = {}): FakeApi {
  const table = new Map(Object.entries({ ...DEFAULTS, ...handlers }));
  const calls: FakeRequest[] = [];
  setCsrfToken(null);
  setFetchForTests(async (input, init) => {
    const url = new URL(String(input), 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = url.pathname.replace(/^\/api/, '');
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    const request: FakeRequest = { method, path, query: url.searchParams, body, headers: new Headers(init?.headers as Record<string, string>) };
    calls.push(request);
    const handler = table.get(`${method} ${path}`);
    return handler ? handler(request) : apiError(404, 'not_found');
  });
  return {
    calls,
    on: (route, handler) => void table.set(route, handler),
    count: (route) => calls.filter((c) => `${c.method} ${c.path}` === route).length,
  };
}

export function removeFakeApi(): void {
  setFetchForTests(null);
  setCsrfToken(null);
}
