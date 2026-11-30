import { describe, expect, it } from 'vitest';
import { LoginThrottle } from './throttle.js';

function make(options: ConstructorParameters<typeof LoginThrottle>[0] = {}) {
  const clock = { now: 1_000_000 };
  return { clock, throttle: new LoginThrottle({ now: () => clock.now, ...options }) };
}
const MIN = 60_000;

describe('LoginThrottle', () => {
  it('allows attempts until the 5th failure, then locks for 15 minutes', () => {
    const { throttle, clock } = make();
    for (let i = 0; i < 4; i++) {
      expect(throttle.check('k').allowed).toBe(true);
      throttle.failure('k');
    }
    expect(throttle.check('k').allowed).toBe(true); // 4 failures: still open
    throttle.failure('k'); // the 5th
    expect(throttle.check('k')).toEqual({ allowed: false, retryAfterSeconds: 900 });
    clock.now += 10 * MIN;
    expect(throttle.check('k')).toEqual({ allowed: false, retryAfterSeconds: 300 });
    clock.now += 5 * MIN;
    expect(throttle.check('k').allowed).toBe(true);
  });

  it('keeps every key separate (one person\'s mistakes never lock another)', () => {
    const { throttle } = make();
    for (let i = 0; i < 5; i++) throttle.failure('a');
    expect(throttle.check('a').allowed).toBe(false);
    expect(throttle.check('b').allowed).toBe(true);
  });

  it('forgets old failures: 4 mistakes spread over more than 15 minutes never lock', () => {
    const { throttle, clock } = make();
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 4; i++) throttle.failure('k');
      clock.now += 16 * MIN;
    }
    expect(throttle.check('k').allowed).toBe(true);
  });

  it('a success clears the counter', () => {
    const { throttle } = make();
    for (let i = 0; i < 4; i++) throttle.failure('k');
    throttle.success('k');
    for (let i = 0; i < 4; i++) throttle.failure('k');
    expect(throttle.check('k').allowed).toBe(true);
  });

  it('doubles every further lock (15 min, 30 min, 1 h …) and never goes past 24 hours', () => {
    const { throttle, clock } = make();
    const lock = () => {
      for (let i = 0; i < 5; i++) throttle.failure('k');
      return throttle.check('k').retryAfterSeconds;
    };
    expect(lock()).toBe(15 * 60);
    clock.now += 15 * MIN + 1000;
    for (let i = 0; i < 4; i++) throttle.failure('k'); // the counter restarted: 4 more mistakes do not lock yet
    expect(throttle.check('k').allowed).toBe(true);
    throttle.failure('k');
    expect(throttle.check('k').retryAfterSeconds).toBe(30 * 60);
    clock.now += 30 * MIN + 1000;
    expect(lock()).toBe(60 * 60);
    // keep failing the moment each lock ends: 2 h, 4 h, 8 h, 16 h, then it would be 32 h — but 24 h is the ceiling
    const seen: number[] = [];
    for (let n = 0; n < 8; n++) {
      clock.now += throttle.check('k').retryAfterSeconds * 1000 + 1000;
      seen.push(lock());
    }
    expect(seen.slice(0, 4)).toEqual([2 * 3600, 4 * 3600, 8 * 3600, 16 * 3600]);
    expect(seen.slice(4)).toEqual([24 * 3600, 24 * 3600, 24 * 3600, 24 * 3600]);
  });

  it('forgets the whole history after 24 hours without a failure (a lock does not follow someone for ever)', () => {
    const { throttle, clock } = make();
    for (let i = 0; i < 5; i++) throttle.failure('k');
    for (let round = 0; round < 3; round++) {
      clock.now += 20 * MIN;
      for (let i = 0; i < 5; i++) throttle.failure('k');
    }
    expect(throttle.check('k').retryAfterSeconds).toBeGreaterThan(60 * 60); // escalated
    clock.now += throttle.check('k').retryAfterSeconds * 1000 + 23 * 3_600_000; // 23 h of quiet after the lock ended: still remembered
    for (let i = 0; i < 5; i++) throttle.failure('k');
    expect(throttle.check('k').retryAfterSeconds).toBeGreaterThan(60 * 60);
    clock.now += throttle.check('k').retryAfterSeconds * 1000 + 25 * 3_600_000; // 25 h of quiet after the lock ended: forgotten
    for (let i = 0; i < 5; i++) throttle.failure('k');
    expect(throttle.check('k').retryAfterSeconds).toBe(15 * 60); // back to the first step
  });

  it('keeps memory bounded: far more keys than the limit never grow the table past it', () => {
    const { throttle } = make({ maxKeys: 50 });
    for (let i = 0; i < 500; i++) throttle.failure(`key-${i}`);
    const size = (throttle as unknown as { entries: Map<string, unknown> }).entries.size;
    expect(size).toBeLessThanOrEqual(50);
  });

  it('honours custom limits', () => {
    const { throttle } = make({ maxFailures: 2, lockMs: MIN });
    throttle.failure('k');
    throttle.failure('k');
    expect(throttle.check('k')).toEqual({ allowed: false, retryAfterSeconds: 60 });
  });
});
