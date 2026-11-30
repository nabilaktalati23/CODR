import { demoToday, INVITE_TTL_HOURS, readCompanies, roundTrip, writeCompanies } from './demoStore';
import { ApiError, type FieldIssue } from './errors';
import { MAX_SEATS, type Company, type CreateCompanyResult, type InvitationReceipt, type NewCompanyInput } from './types';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function isRealDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** The rules of SA4, enforced here (and later by the backend): the screen only translates the codes. */
export function validateNewCompany(input: NewCompanyInput, existing: Company[]): FieldIssue[] {
  const issues: FieldIssue[] = [];
  if (input.name.trim() === '') issues.push({ field: 'name', code: 'required' });
  if (input.ownerName.trim() === '') issues.push({ field: 'ownerName', code: 'required' });

  const email = input.ownerEmail.trim().toLowerCase();
  if (email === '') issues.push({ field: 'ownerEmail', code: 'required' });
  else if (!EMAIL.test(email)) issues.push({ field: 'ownerEmail', code: 'invalid_email' });
  else if (existing.some((c) => c.owner.email.toLowerCase() === email)) issues.push({ field: 'ownerEmail', code: 'email_taken' });

  if (!Number.isInteger(input.seatCap) || input.seatCap < 1 || input.seatCap > MAX_SEATS) issues.push({ field: 'seatCap', code: 'seat_cap_range' });

  const startOk = isRealDate(input.subscriptionStart);
  const endOk = isRealDate(input.subscriptionEnd);
  if (!startOk) issues.push({ field: 'subscriptionStart', code: 'invalid_date' });
  if (!endOk) issues.push({ field: 'subscriptionEnd', code: 'invalid_date' });
  if (startOk && endOk && input.subscriptionEnd <= input.subscriptionStart) issues.push({ field: 'subscriptionEnd', code: 'date_order' });
  return issues;
}

function receiptFor(email: string): InvitationReceipt {
  const expires = new Date(`${demoToday()}T12:00:00Z`);
  expires.setUTCHours(expires.getUTCHours() + INVITE_TTL_HOURS);
  return { sentTo: email, expiresAt: expires.toISOString(), simulated: true };
}

/** Newest first, so a company just added is the first row. */
export function listCompanies(): Promise<Company[]> {
  return roundTrip(() => readCompanies().sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : b.id.localeCompare(a.id))));
}

export function getCompany(id: string): Promise<Company> {
  return roundTrip(() => {
    const found = readCompanies().find((c) => c.id === id);
    if (!found) throw new ApiError('not_found');
    return found;
  });
}

/** Creates the company with its first Owner/Admin in state `invited` and «sends» the activation invitation (simulated). */
export function createCompany(input: NewCompanyInput): Promise<CreateCompanyResult> {
  return roundTrip(() => {
    const all = readCompanies();
    const issues = validateNewCompany(input, all);
    if (issues.length > 0) throw new ApiError('validation', issues);

    const number = all.reduce((max, c) => Math.max(max, Number(c.id.replace('c-', '')) || 0), 0) + 1;
    const company: Company = {
      id: `c-${String(number).padStart(3, '0')}`,
      name: input.name.trim(),
      status: 'active',
      subscriptionStart: input.subscriptionStart,
      subscriptionEnd: input.subscriptionEnd,
      seatCap: input.seatCap,
      seatsUsed: 1, // the invited Owner/Admin holds the first seat
      owner: { name: input.ownerName.trim(), email: input.ownerEmail.trim().toLowerCase(), state: 'invited' },
      language: input.language,
      createdAt: demoToday(),
    };
    writeCompanies([...all, company]);
    return { company, invitation: receiptFor(company.owner.email) };
  });
}

/** Re-sends the invitation to an Owner/Admin who has not activated yet (simulated). */
export function resendInvitation(companyId: string): Promise<InvitationReceipt> {
  return roundTrip(() => {
    const company = readCompanies().find((c) => c.id === companyId);
    if (!company) throw new ApiError('not_found');
    if (company.owner.state !== 'invited') throw new ApiError('validation', [{ field: 'owner', code: 'already_active' }]);
    return receiptFor(company.owner.email);
  });
}
