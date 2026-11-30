import { COMPANY_FIXTURES, DEMO_TODAY } from '../../demo/fixtures/companies';
import { ApiError } from './errors';
import type { Company } from './types';

/* The Demo "server": an in-memory list seeded from the fixtures, remembered in this browser (localStorage) so a company added
   in the demo is still there after a reload. Nothing leaves the browser. `resetDemoData()` goes back to the fixtures. */

const STORAGE_KEY = 'codr.demo.companies';
export const INVITE_TTL_HOURS = 72; // DEMO value: the real lifetime of an activation link is still an open decision (D-13/D-14)

type Settings = { latencyMs: number; failNext: boolean };
const settings: Settings = { latencyMs: 350, failNext: false };

/** Test / state-screen switches: make every call instant, or make the next call fail like a lost connection. */
export function configureDemoApi(next: Partial<Settings>): void {
  Object.assign(settings, next);
}

let memory: Company[] | null = null;

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function load(): Company[] {
  if (memory) return memory;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        memory = parsed as Company[];
        return memory;
      }
    }
  } catch {
    /* private mode or corrupt data: fall back to the fixtures */
  }
  memory = clone(COMPANY_FIXTURES);
  return memory;
}

export function readCompanies(): Company[] {
  return clone(load());
}

export function writeCompanies(next: Company[]): void {
  memory = clone(next);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(memory));
  } catch {
    /* storage unavailable: the in-memory copy still works for this session */
  }
}

export function resetDemoData(): void {
  memory = null;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/** Waits like a network would, and fails once when asked to. Every api function goes through this. */
export async function roundTrip<T>(work: () => T): Promise<T> {
  if (settings.latencyMs > 0) await new Promise((resolve) => setTimeout(resolve, settings.latencyMs));
  if (settings.failNext) {
    settings.failNext = false;
    throw new ApiError('network');
  }
  return work();
}

export function demoToday(): string {
  return DEMO_TODAY;
}
