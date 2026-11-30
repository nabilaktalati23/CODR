import { MAX_SEATS, type NewCompanyInput } from './types';
import type { FieldIssue } from './http';

/* The same rules, with the same codes, as the server (apps/api/src/platform/validation.ts), so a form can show the problem BEFORE the
   request. The server checks again and also knows two things the browser cannot: an e-mail that cannot be used (`email_unavailable`, one answer for every reason) and a cap
   below the current members (`seat_cap_below_members`). */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isRealDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const name = (field: string, value: string, issues: FieldIssue[]) => {
  const trimmed = value.trim();
  if (trimmed === '') issues.push({ field, code: 'required' });
  else if (trimmed.length > 120) issues.push({ field, code: 'too_long' });
};

export function validateCompany(input: NewCompanyInput): FieldIssue[] {
  const issues: FieldIssue[] = [];
  name('name', input.name, issues);
  name('ownerName', input.ownerName, issues);
  const email = input.ownerEmail.trim();
  if (email === '') issues.push({ field: 'ownerEmail', code: 'required' });
  else if (!EMAIL.test(email) || email.length > 254) issues.push({ field: 'ownerEmail', code: 'invalid_email' });
  if (!Number.isInteger(input.seatCap) || input.seatCap < 1 || input.seatCap > MAX_SEATS) issues.push({ field: 'seatCap', code: 'seat_cap_range' });
  const startOk = isRealDate(input.subscriptionStart);
  const endOk = isRealDate(input.subscriptionEnd);
  if (!startOk) issues.push({ field: 'subscriptionStart', code: 'invalid_date' });
  if (!endOk) issues.push({ field: 'subscriptionEnd', code: 'invalid_date' });
  if (startOk && endOk && input.subscriptionEnd <= input.subscriptionStart) issues.push({ field: 'subscriptionEnd', code: 'date_order' });
  return issues;
}
