/* «At most `max` per `windowMs` per key». `hit()` counts the attempt and says whether it is allowed. Used to keep one e-mail address
   from being flooded with reset messages (the caller silently does nothing when it says no, so nothing is revealed). In memory,
   bounded, right for one instance. */
export type WindowOptions = { max: number; windowMs: number; maxKeys?: number; now?: () => number };

export class WindowCounter {
  private readonly hits = new Map<string, number[]>();
  private readonly max: number;
  private readonly windowMs: number;
  private readonly maxKeys: number;
  private readonly now: () => number;

  constructor(options: WindowOptions) {
    this.max = options.max;
    this.windowMs = options.windowMs;
    this.maxKeys = options.maxKeys ?? 10_000;
    this.now = options.now ?? Date.now;
  }

  hit(key: string): boolean {
    const now = this.now();
    const recent = (this.hits.get(key) ?? []).filter((time) => now - time < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.delete(key); // re-insert so the oldest keys come first when memory has to be trimmed
    this.hits.set(key, recent);
    while (this.hits.size > this.maxKeys) {
      const oldest = this.hits.keys().next().value;
      if (oldest === undefined) break;
      this.hits.delete(oldest);
    }
    return true;
  }
}
