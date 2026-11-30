import { Writable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import type { Database } from '../db/database.js';

/* WHICH address is «the client»: it feeds the per-IP request limits, the sign-in lock-out (e-mail + address) and the log lines, so it
   must be the socket's unless TRUST_PROXY says a proxy sits in front. (.env.example explains how to choose.) The database is a stub
   that fails loudly: every request here is stopped by validation (400) or by a limit (429) before it. */

const ORIGIN = 'http://localhost:5173';
const PEER = '10.0.0.5'; // the socket's address: the proxy, or the client itself when nothing is in front
const noDb: Database = { run: async () => { throw new Error('the database must not be used in this test'); }, close: async () => undefined };

const opened: Array<{ close: () => Promise<undefined> }> = [];
afterEach(async () => {
  while (opened.length) await opened.pop()?.close();
});

async function make(env: Record<string, string> = {}, logStream?: Writable) {
  const config = loadConfig({ DATABASE_URL: 'postgresql://stub:stub@127.0.0.1:5432/stub', LOG_LEVEL: logStream ? 'info' : 'silent', ...env });
  const app = await buildApp(config, logStream ? { db: noDb, logStream } : { db: noDb });
  opened.push(app);
  return app;
}

// An empty body fails validation (400), so nothing is hashed, yet the request counts against the route's limit: 20 a minute per address.
const signIn = (app: Awaited<ReturnType<typeof make>>, forwardedFor?: string) =>
  app.inject({ method: 'POST', url: '/auth/sign-in', remoteAddress: PEER, headers: { origin: ORIGIN, ...(forwardedFor ? { 'x-forwarded-for': forwardedFor } : {}) }, payload: {} });

const statusesOf = async (app: Awaited<ReturnType<typeof make>>, forwardedFor: (i: number) => string | undefined, count = 21) => {
  const statuses: number[] = [];
  for (let i = 0; i < count; i++) statuses.push((await signIn(app, forwardedFor(i))).statusCode);
  return statuses;
};

describe('TRUST_PROXY=false (the default): the socket decides, X-Forwarded-For is ignored', () => {
  it('cannot be used to pick another address: 21 «different» clients are still one, and the 21st is limited', async () => {
    const app = await make();
    const statuses = await statusesOf(app, (i) => `203.0.113.${i + 1}`);
    expect(statuses.slice(0, 20).every((status) => status === 400)).toBe(true);
    expect(statuses[20]).toBe(429);
  });

  it('puts the socket address in the log line, whatever the header says', async () => {
    const lines: string[] = [];
    const app = await make({}, new Writable({ write: (chunk, _encoding, done) => { lines.push(String(chunk)); done(); } }));
    await signIn(app, '203.0.113.77');
    const addresses = lines.map((line) => JSON.parse(line) as { req?: { remoteAddress?: string } }).flatMap((entry) => (entry.req?.remoteAddress ? [entry.req.remoteAddress] : []));
    expect(addresses.length).toBeGreaterThan(0);
    expect(new Set(addresses)).toEqual(new Set([PEER]));
  });
});

describe('TRUST_PROXY=true: the first X-Forwarded-For entry is the client', () => {
  it('gives each client behind the proxy its own budget of requests', async () => {
    const app = await make({ TRUST_PROXY: 'true' });
    const statuses = await statusesOf(app, (i) => `203.0.113.${i + 1}`);
    expect(statuses.every((status) => status === 400)).toBe(true);
  });

  it('still limits ONE client: its 21st request in a minute is answered 429', async () => {
    const app = await make({ TRUST_PROXY: 'true' });
    const statuses = await statusesOf(app, () => '203.0.113.9');
    expect(statuses.slice(0, 20).every((status) => status === 400)).toBe(true);
    expect(statuses[20]).toBe(429);
  });

  it('puts the forwarded client address in the log line', async () => {
    const lines: string[] = [];
    const app = await make({ TRUST_PROXY: 'true' }, new Writable({ write: (chunk, _encoding, done) => { lines.push(String(chunk)); done(); } }));
    await signIn(app, '203.0.113.77');
    const addresses = lines.map((line) => JSON.parse(line) as { req?: { remoteAddress?: string } }).flatMap((entry) => (entry.req?.remoteAddress ? [entry.req.remoteAddress] : []));
    expect(addresses.length).toBeGreaterThan(0);
    expect(new Set(addresses)).toEqual(new Set(['203.0.113.77']));
  });

  it('is only safe when the proxy REPLACES the header: a proxy that APPENDS lets the client write the entry that counts', async () => {
    const app = await make({ TRUST_PROXY: 'true' });
    // the proxy saw 203.0.113.9 and appended it after whatever the client sent: the FIRST entry is the client's own choice
    const statuses = await statusesOf(app, (i) => `198.51.100.${i + 1}, 203.0.113.9`);
    expect(statuses.every((status) => status === 400)).toBe(true); // no limit ever applies to that client
  });
});
