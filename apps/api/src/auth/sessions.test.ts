import { describe, expect, it, vi } from 'vitest';
import type { Database } from '../db/database.js';
import { authenticate, revokeByToken } from './sessions.js';
import { newToken } from './tokens.js';

/* A database that records every call: proves what NEVER reaches the database. (The behaviour with a real one is in auth.db.test.ts.) */
function recordingDb() {
  const run = vi.fn(async () => {
    throw new Error('the database must not be touched');
  });
  const db = { run, close: async () => undefined } as unknown as Database;
  return { db, run };
}
const SETTINGS = { sessionIdleMinutes: 120, sessionMaxHours: 12 };

describe('what a cookie must look like before any database work', () => {
  it.each([undefined, null, '', 'abc', 'A'.repeat(42), 'A'.repeat(44), `${'A'.repeat(42)}=`, `${'A'.repeat(42)}!`, "' OR 1=1 --", 'x'.repeat(5000), 42, {}, ['A'.repeat(43)]])(
    'authenticate() answers null for %j without calling the database',
    async (junk) => {
      const { db, run } = recordingDb();
      await expect(authenticate(db, junk, SETTINGS, new Date())).resolves.toBeNull();
      expect(run).not.toHaveBeenCalled();
    },
  );

  it('revokeByToken() ignores junk without calling the database', async () => {
    const { db, run } = recordingDb();
    for (const junk of [undefined, '', 'nope', "x'; drop table sessions; --"]) await revokeByToken(db, junk, new Date());
    expect(run).not.toHaveBeenCalled();
  });

  it('a well-formed token DOES go to the database (so the checks above are not vacuous)', async () => {
    const { db, run } = recordingDb();
    await expect(authenticate(db, newToken().token, SETTINGS, new Date())).rejects.toThrow('the database must not be touched');
    expect(run).toHaveBeenCalledTimes(1);
  });
});
