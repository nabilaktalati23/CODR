import { z } from 'zod';
import { ApiHttpError } from '../http/errors.js';
import { isRealDate } from '../platform/validation.js';

/* The rules of clients and projects, with the codes the web app translates (required, too_long, invalid_email, invalid_date) plus a few
   of their own. Two steps: zod checks the SHAPE (right types, no unknown keys, sane lengths), then the VALUES. A field that is
   «nullable» may be sent as null to clear it. */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const PROJECT_KEY = /^[A-Z]{2,6}$/;
export type Issue = { field: string; code: string };

export function fail(issues: Issue[]): never {
  throw new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', { fields: issues });
}
export function shape<S extends z.ZodType>(schema: S, body: unknown): z.infer<S> {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  return fail(parsed.error.issues.map((issue) => ({ field: issue.path.join('.') || '(body)', code: issue.code })));
}

export const name = (field: string, value: string, issues: Issue[]): string => {
  const trimmed = value.trim();
  if (trimmed === '') issues.push({ field, code: 'required' });
  else if (trimmed.length > 120) issues.push({ field, code: 'too_long' });
  return trimmed;
};
/** `null` or an empty text means «none»; otherwise the trimmed text, at most `max` characters. */
export const optionalText = (field: string, value: string | null | undefined, max: number, issues: Issue[]): string | null | undefined => {
  if (value === undefined) return undefined;
  const trimmed = (value ?? '').trim();
  if (trimmed === '') return null;
  if (trimmed.length > max) issues.push({ field, code: 'too_long' });
  return trimmed;
};
export const id = (field: string, value: string | null | undefined, issues: Issue[]): string | null | undefined => {
  if (value === undefined || value === null) return value;
  if (!UUID.test(value)) issues.push({ field, code: 'invalid_id' });
  return value;
};

// ---- clients
export type ClientInput = { name: string; contactName: string | null; contactEmail: string | null; note: string | null };
export type ClientPatch = Partial<ClientInput>;
const clientShape = z.object({ name: z.string().max(500), contactName: z.string().max(500).nullable(), contactEmail: z.string().max(500).nullable(), note: z.string().max(5000).nullable() }).strict();

function checkClient(input: Partial<z.infer<typeof clientShape>>): ClientPatch {
  const issues: Issue[] = [];
  const out: ClientPatch = {};
  if (input.name !== undefined) out.name = name('name', input.name, issues);
  const contactName = optionalText('contactName', input.contactName, 120, issues);
  if (contactName !== undefined) out.contactName = contactName;
  if (input.contactEmail !== undefined) {
    const email = (input.contactEmail ?? '').trim().toLowerCase();
    if (email === '') out.contactEmail = null;
    else if (!EMAIL.test(email) || email.length > 254) issues.push({ field: 'contactEmail', code: 'invalid_email' });
    else out.contactEmail = email;
  }
  const note = optionalText('note', input.note, 1000, issues);
  if (note !== undefined) out.note = note;
  if (issues.length > 0) fail(issues);
  return out;
}

export function parseClientCreate(body: unknown): ClientInput {
  const input = shape(clientShape.partial(), body);
  if (input.name === undefined) return fail([{ field: 'name', code: 'required' }]);
  const checked = checkClient(input);
  return { name: checked.name!, contactName: checked.contactName ?? null, contactEmail: checked.contactEmail ?? null, note: checked.note ?? null };
}
export function parseClientPatch(body: unknown): ClientPatch {
  const input = shape(clientShape.partial(), body);
  if (Object.keys(input).length === 0) return fail([{ field: '(body)', code: 'nothing_to_change' }]);
  return checkClient(input);
}

// ---- projects
export type ProjectInput = { key: string; name: string; description: string | null; clientId: string | null; managerId: string | null; dueDate: string | null };
export type ProjectPatch = { name?: string; description?: string | null; clientId?: string | null; managerId?: string; dueDate?: string | null };
const createShape = z
  .object({ key: z.string().max(40), name: z.string().max(500), description: z.string().max(10_000).nullable().optional(), clientId: z.string().max(64).nullable().optional(), managerId: z.string().max(64).nullable().optional(), dueDate: z.string().max(40).nullable().optional() })
  .strict();
const patchShape = z.object({ name: z.string().max(500), description: z.string().max(10_000).nullable(), clientId: z.string().max(64).nullable(), managerId: z.string().max(64), dueDate: z.string().max(40).nullable() }).partial().strict();

const dueDate = (value: string | null | undefined, issues: Issue[]): string | null | undefined => {
  if (value === undefined) return undefined;
  const trimmed = (value ?? '').trim();
  if (trimmed === '') return null;
  if (!isRealDate(trimmed)) issues.push({ field: 'dueDate', code: 'invalid_date' });
  return trimmed;
};

export function parseProjectCreate(body: unknown): ProjectInput {
  const input = shape(createShape, body);
  const issues: Issue[] = [];
  // the key is accepted in either case and stored in capitals
  const key = input.key.trim().toUpperCase();
  if (key === '') issues.push({ field: 'key', code: 'required' });
  else if (!PROJECT_KEY.test(key)) issues.push({ field: 'key', code: 'invalid_key' });
  const title = name('name', input.name, issues);
  const description = optionalText('description', input.description, 2000, issues) ?? null;
  const clientId = id('clientId', input.clientId, issues) ?? null;
  const managerId = id('managerId', input.managerId, issues) ?? null;
  const due = dueDate(input.dueDate, issues) ?? null;
  if (issues.length > 0) fail(issues);
  return { key, name: title, description, clientId, managerId, dueDate: due };
}

export function parseProjectPatch(body: unknown): ProjectPatch {
  const input = shape(patchShape, body);
  if (Object.keys(input).length === 0) return fail([{ field: '(body)', code: 'nothing_to_change' }]);
  const issues: Issue[] = [];
  const out: ProjectPatch = {};
  if (input.name !== undefined) out.name = name('name', input.name, issues);
  const description = optionalText('description', input.description, 2000, issues);
  if (description !== undefined) out.description = description;
  const clientId = id('clientId', input.clientId, issues);
  if (clientId !== undefined) out.clientId = clientId;
  if (input.managerId !== undefined) {
    id('managerId', input.managerId, issues);
    out.managerId = input.managerId;
  }
  const due = dueDate(input.dueDate, issues);
  if (due !== undefined) out.dueDate = due;
  if (issues.length > 0) fail(issues);
  return out;
}

export function parseMemberAdd(body: unknown): { userId: string } {
  const input = shape(z.object({ userId: z.string().max(64) }).strict(), body);
  const issues: Issue[] = [];
  id('userId', input.userId, issues);
  if (issues.length > 0) fail(issues);
  return { userId: input.userId };
}

export const STATUS_FILTERS = ['open', 'draft', 'active', 'archived', 'all'] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];
export function parseStatusFilter(query: unknown): StatusFilter {
  const value = (query as { status?: unknown } | null)?.status;
  if (value === undefined) return 'open';
  if (typeof value === 'string' && (STATUS_FILTERS as readonly string[]).includes(value)) return value as StatusFilter;
  return fail([{ field: 'status', code: 'invalid_value' }]);
}
