import { describe, expect, it } from 'vitest';
import { createBackground } from '../http/background.js';
import { WindowCounter } from './limits.js';

describe('WindowCounter', () => {
  const make = (max = 3, windowMs = 60_000) => {
    const clock = { now: 1_000 };
    return { clock, counter: new WindowCounter({ max, windowMs, now: () => clock.now }) };
  };

  it('allows `max` hits per window, then refuses', () => {
    const { counter } = make();
    expect([counter.hit('k'), counter.hit('k'), counter.hit('k'), counter.hit('k'), counter.hit('k')]).toEqual([true, true, true, false, false]);
  });

  it('allows again once the window has passed (hits expire one by one)', () => {
    const { counter, clock } = make();
    counter.hit('k');
    clock.now += 30_000;
    counter.hit('k');
    counter.hit('k');
    expect(counter.hit('k')).toBe(false);
    clock.now += 30_001; // the first hit is now 60.001 s old
    expect(counter.hit('k')).toBe(true);
    expect(counter.hit('k')).toBe(false);
  });

  it('counts every key separately', () => {
    const { counter } = make(1);
    expect(counter.hit('a')).toBe(true);
    expect(counter.hit('b')).toBe(true);
    expect(counter.hit('a')).toBe(false);
  });

  it('does not count a refused hit (so it cannot extend its own punishment)', () => {
    const { counter, clock } = make(1);
    counter.hit('k');
    for (let i = 0; i < 100; i++) counter.hit('k');
    clock.now += 60_001;
    expect(counter.hit('k')).toBe(true);
  });

  it('keeps memory bounded', () => {
    const counter = new WindowCounter({ max: 1, windowMs: 60_000, maxKeys: 20 });
    for (let i = 0; i < 500; i++) counter.hit(`key-${i}`);
    expect((counter as unknown as { hits: Map<string, unknown> }).hits.size).toBeLessThanOrEqual(20);
  });
});

describe('background work', () => {
  it('runs after the caller continues, and settled() waits for it', async () => {
    const background = createBackground();
    const events: string[] = [];
    background.run(async () => {
      await new Promise((r) => setTimeout(r, 20));
      events.push('job done');
    }, () => events.push('error'));
    events.push('caller continued');
    await background.settled();
    expect(events).toEqual(['caller continued', 'job done']);
  });

  it('hands an error to the handler instead of throwing it into the void, and keeps going', async () => {
    const background = createBackground();
    const errors: unknown[] = [];
    const ran: number[] = [];
    background.run(async () => { throw new Error('boom'); }, (e) => errors.push(e));
    background.run(async () => { ran.push(2); }, (e) => errors.push(e));
    await background.settled();
    expect(errors).toHaveLength(1);
    expect((errors[0] as Error).message).toBe('boom');
    expect(ran).toEqual([2]);
  });

  it('settled() also waits for jobs started while it waits', async () => {
    const background = createBackground();
    const done: string[] = [];
    background.run(async () => {
      await new Promise((r) => setTimeout(r, 10));
      background.run(async () => { await new Promise((r) => setTimeout(r, 10)); done.push('second'); }, () => undefined);
      done.push('first');
    }, () => undefined);
    await background.settled();
    expect(done).toEqual(['first', 'second']);
  });

  it('settled() returns at once when nothing is running', async () => {
    await expect(createBackground().settled()).resolves.toBeUndefined();
  });
});
