/* Slows password guessing. Failures are counted per KEY (the caller uses «this e-mail from this IP address»): after `maxFailures`
   inside `windowMs` the key is locked — even for the right password. Each further lock is TWICE as long as the one before
   (15 min, 30 min, 1 h … at most 24 h), so patient guessing gets nowhere. A success, or 24 hours of quiet (counted from the end of
   the last lock), clears the history. Keying on the PAIR means an attacker typing wrong passwords for someone's e-mail locks only their own address, not the
   real person. It lives in this process's memory: right for one instance (each company gets its own), not for several behind a
   balancer. */

export type ThrottleOptions = { maxFailures?: number; windowMs?: number; lockMs?: number; maxLockMs?: number; forgetAfterMs?: number; maxKeys?: number; now?: () => number };

type Entry = { failures: number; windowStart: number; lockedUntil: number; locks: number; lastFailure: number };

export class LoginThrottle {
  private readonly entries = new Map<string, Entry>();
  private readonly maxFailures: number;
  private readonly windowMs: number;
  private readonly lockMs: number;
  private readonly maxLockMs: number;
  private readonly forgetAfterMs: number;
  private readonly maxKeys: number;
  private readonly now: () => number;

  constructor(options: ThrottleOptions = {}) {
    this.maxFailures = options.maxFailures ?? 5;
    this.windowMs = options.windowMs ?? 15 * 60_000;
    this.lockMs = options.lockMs ?? 15 * 60_000;
    this.maxLockMs = options.maxLockMs ?? 24 * 3_600_000;
    this.forgetAfterMs = options.forgetAfterMs ?? 24 * 3_600_000;
    this.maxKeys = options.maxKeys ?? 10_000;
    this.now = options.now ?? Date.now;
  }

  /** `retryAfterSeconds` is 0 when the attempt may go ahead. */
  check(key: string): { allowed: boolean; retryAfterSeconds: number } {
    const entry = this.entries.get(key);
    const now = this.now();
    if (entry && entry.lockedUntil > now) return { allowed: false, retryAfterSeconds: Math.ceil((entry.lockedUntil - now) / 1000) };
    return { allowed: true, retryAfterSeconds: 0 };
  }

  failure(key: string): void {
    const now = this.now();
    this.prune(now);
    let entry = this.entries.get(key);
    if (!entry || now - Math.max(entry.lastFailure, entry.lockedUntil) > this.forgetAfterMs) { // quiet = no failure since the LAST of: the last mistake, the end of the last lock
      entry = { failures: 0, windowStart: now, lockedUntil: 0, locks: 0, lastFailure: now };
      this.entries.set(key, entry);
    } else if (entry.lockedUntil <= now && now - entry.windowStart > this.windowMs) {
      entry.failures = 0; // mistakes spread over a long time do not add up
      entry.windowStart = now;
    }
    entry.lastFailure = now;
    entry.failures += 1;
    if (entry.failures >= this.maxFailures) {
      entry.locks += 1;
      entry.lockedUntil = now + Math.min(this.lockMs * 2 ** (entry.locks - 1), this.maxLockMs);
      entry.failures = 0;
      entry.windowStart = entry.lockedUntil;
    }
  }

  success(key: string): void {
    this.entries.delete(key);
  }

  /** Bounded memory: forget what can no longer matter; if there are still too many, drop the oldest. */
  private prune(now: number): void {
    if (this.entries.size < this.maxKeys) return;
    for (const [key, entry] of this.entries) {
      if (now - Math.max(entry.lastFailure, entry.lockedUntil) > this.forgetAfterMs) this.entries.delete(key);
    }
    while (this.entries.size >= this.maxKeys) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}
