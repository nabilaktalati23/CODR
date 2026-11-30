/* Work that must NOT delay the answer. Used where the time a request takes could reveal a secret: «reset my password» answers at
   once, identically, for a known and an unknown e-mail, and does the real work afterwards. Errors are handed to `onError` (never
   thrown into the void); `settled()` lets tests and the shutdown wait for everything that is still running. */

export type Background = {
  run(work: () => Promise<void>, onError: (error: unknown) => void): void;
  settled(): Promise<void>;
};

export function createBackground(): Background {
  const pending = new Set<Promise<void>>();
  return {
    run(work, onError) {
      const job: Promise<void> = (async () => {
        try {
          await work();
        } catch (error) {
          onError(error);
        }
      })().finally(() => pending.delete(job));
      pending.add(job);
    },
    async settled() {
      while (pending.size > 0) await Promise.allSettled([...pending]);
    },
  };
}
