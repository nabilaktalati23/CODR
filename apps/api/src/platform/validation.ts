import { z } from 'zod';
import { ApiHttpError } from '../http/errors.js';

/* The rules of «create / edit a company». They are the SAME rules, with the SAME codes, as `validateNewCompany` in the web app
   (apps/web/src/api/companies.ts), so a screen that already translates those codes needs nothing new. The database enforces them
   again (CHECK constraints), this layer only makes the answer precise.
   Two steps: (1) zod checks the SHAPE (right types, no unknown keys, sane lengths); (2) the rules below check the VALUES. */

export const MAX_SEATS = 15;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export type Issue = { field: string; code: string };
export type CompanyInput = { name: string; ownerName: string; ownerEmail: string; seatCap: number; subscriptionStart: string; subscriptionEnd: string; language: 'tr' | 'en' | 'ar' };
export type CompanyPatch = Partial<Pick<CompanyInput, 'name' | 'seatCap' | 'subscriptionStart' | 'subscriptionEnd' | 'language'>>;

const language = z.enum(['tr', 'en', 'ar']);
const createShape = z
  .object({
    name: z.string().max(500),
    ownerName: z.string().max(500),
    ownerEmail: z.string().max(500),
    seatCap: z.number(),
    subscriptionStart: z.string().max(40),
    subscriptionEnd: z.string().max(40),
    language,
  })
  .strict();
const patchShape = z
  .object({ name: z.string().max(500), seatCap: z.number(), subscriptionStart: z.string().max(40), subscriptionEnd: z.string().max(40), language })
  .partial()
  .strict();
const statusShape = z.object({ status: z.enum(['active', 'frozen', 'expired']), reason: z.string().max(2000).optional() }).strict();

export function isRealDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function shape<S extends z.ZodType>(schema: S, body: unknown): z.infer<S> {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  throw new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', {
    fields: parsed.error.issues.map((issue) => ({ field: issue.path.join('.') || '(body)', code: issue.code })),
  });
}

function fail(issues: Issue[]): never {
  throw new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', { fields: issues });
}

const text = (field: string, value: string, issues: Issue[]) => {
  const trimmed = value.trim();
  if (trimmed === '') issues.push({ field, code: 'required' });
  else if (trimmed.length > 120) issues.push({ field, code: 'too_long' });
  return trimmed;
};
const cap = (value: number, issues: Issue[]) => {
  if (!Number.isInteger(value) || value < 1 || value > MAX_SEATS) issues.push({ field: 'seatCap', code: 'seat_cap_range' });
};
function dates(start: string, end: string, issues: Issue[]) {
  const startOk = isRealDate(start);
  const endOk = isRealDate(end);
  if (!startOk) issues.push({ field: 'subscriptionStart', code: 'invalid_date' });
  if (!endOk) issues.push({ field: 'subscriptionEnd', code: 'invalid_date' });
  if (startOk && endOk && end <= start) issues.push({ field: 'subscriptionEnd', code: 'date_order' });
}

export function parseCreate(body: unknown): CompanyInput {
  const input = shape(createShape, body);
  const issues: Issue[] = [];
  const name = text('name', input.name, issues);
  const ownerName = text('ownerName', input.ownerName, issues);
  const ownerEmail = input.ownerEmail.trim().toLowerCase();
  if (ownerEmail === '') issues.push({ field: 'ownerEmail', code: 'required' });
  else if (!EMAIL.test(ownerEmail) || ownerEmail.length > 254) issues.push({ field: 'ownerEmail', code: 'invalid_email' });
  cap(input.seatCap, issues);
  dates(input.subscriptionStart, input.subscriptionEnd, issues);
  if (issues.length > 0) fail(issues);
  return { name, ownerName, ownerEmail, seatCap: input.seatCap, subscriptionStart: input.subscriptionStart, subscriptionEnd: input.subscriptionEnd, language: input.language };
}

/** `current` supplies the dates that are not being changed, so the end-after-start rule is checked on the RESULT. */
export function parsePatch(body: unknown, current: { subscriptionStart: string; subscriptionEnd: string }): CompanyPatch {
  const input = shape(patchShape, body);
  if (Object.keys(input).length === 0) fail([{ field: '(body)', code: 'nothing_to_change' }]);
  const issues: Issue[] = [];
  const patch: CompanyPatch = {};
  if (input.name !== undefined) patch.name = text('name', input.name, issues);
  if (input.seatCap !== undefined) {
    cap(input.seatCap, issues);
    patch.seatCap = input.seatCap;
  }
  if (input.language !== undefined) patch.language = input.language;
  if (input.subscriptionStart !== undefined || input.subscriptionEnd !== undefined) {
    const start = input.subscriptionStart ?? current.subscriptionStart;
    const end = input.subscriptionEnd ?? current.subscriptionEnd;
    dates(start, end, issues);
    if (input.subscriptionStart !== undefined) patch.subscriptionStart = input.subscriptionStart;
    if (input.subscriptionEnd !== undefined) patch.subscriptionEnd = input.subscriptionEnd;
  }
  if (issues.length > 0) fail(issues);
  return patch;
}

export function parseStatus(body: unknown): { status: 'active' | 'frozen' | 'expired'; reason: string | null } {
  const input = shape(statusShape, body);
  const reason = (input.reason ?? '').trim();
  if (input.status !== 'active' && reason === '') fail([{ field: 'reason', code: 'required' }]);
  if (reason.length > 500) fail([{ field: 'reason', code: 'too_long' }]);
  return { status: input.status, reason: reason === '' ? null : reason };
}
