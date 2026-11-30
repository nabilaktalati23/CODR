/* What PostgreSQL itself said, out of a Prisma error.

   A database rule (a trigger, a CHECK) answers with a short stable code such as «plan_locked». Prisma wraps that in a long message which, in
   development, ALSO prints the lines of OUR code around the failing call — and those lines can contain the very same words (a neighbouring
   `throw invalid('project', 'board_closed')`). Matching on the whole text would then mistake our own source for the database's answer.
   So services read only the part that came from PostgreSQL: «Message: \`…\`». Without that part (a connection problem, a unique violation
   that carries its constraint in \`meta\`), the whole text is returned, as before. */
export function pgMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : '';
  const found = /Message: `([^`]*)`/.exec(text);
  return found ? found[1]! : text;
}

/* UA-3: an e-mail address that cannot be used for a NEW account, whoever holds it (a user of this or of another company, a platform administrator,
   a disabled account, an account of a frozen company). Three database rules can say it: the two per-table unique indexes and the registry
   `account_emails`, which raises its own «email_unavailable».

   Prisma does NOT answer in one shape. Measured against the real stack (UA-3c probe):
     - a unique violation (users_email_key, platform_admins_email_key, account_emails_pkey) arrives as `PrismaClientKnownRequestError` code `P2002`; the
       database's own wording is NOT in `message` (which holds the lines of OUR source around the call and ends with «Unique constraint failed on the
       constraint: `x`») but in `meta.driverAdapterError.cause` (`originalCode` 23505, `originalMessage`, `constraint.index`);
     - a trigger or CHECK rule (seat_cap_exceeded) arrives as `P2039` with «Message: `…`» in `message`;
     - a plain pg error (the admin CLI, the tests) carries `code` and `constraint` itself.
   So this reads the STRUCTURE first, follows the `cause` chain, and trusts text only where it is the database's own part, never the whole message.
   Anything it does not recognise is NOT an e-mail clash (the caller rethrows it). */
const EMAIL_CONSTRAINTS = new Set(['users_email_key', 'platform_admins_email_key', 'account_emails_pkey']);
const EMAIL_UNAVAILABLE = 'email_unavailable';

type Bag = Record<string, unknown>;
const bag = (value: unknown): Bag | null => (typeof value === 'object' && value !== null ? (value as Bag) : null);
const constraintName = (value: unknown): string | null => {
  if (typeof value === 'string') return value;
  const inner = bag(value);
  return inner && typeof inner.index === 'string' ? inner.index : null;
};
const isEmailConstraint = (value: unknown): boolean => {
  const name = constraintName(value);
  return name !== null && EMAIL_CONSTRAINTS.has(name);
};

function saysEmailClash(error: Bag): boolean {
  // Prisma: unique violation
  if (error.code === 'P2002') {
    const meta = bag(error.meta);
    const adapter = bag(bag(meta?.driverAdapterError)?.cause);
    if (adapter) return adapter.originalCode === '23505' && (isEmailConstraint(adapter.constraint) || adapter.originalMessage === EMAIL_UNAVAILABLE);
    const target = meta?.target; // the classic engine: the constraint name, or the list of fields
    if (typeof target === 'string') return EMAIL_CONSTRAINTS.has(target);
    if (Array.isArray(target)) return target.some((field) => field === 'email' || (typeof field === 'string' && EMAIL_CONSTRAINTS.has(field)));
    const text = typeof error.message === 'string' ? error.message : '';
    const named = /Unique constraint failed on the constraint: `([^`]+)`\s*$/.exec(text);
    return named ? EMAIL_CONSTRAINTS.has(named[1]!) : /Unique constraint failed on the fields: \(`email`\)\s*$/.test(text);
  }
  // a plain pg error
  if (error.code === '23505') return isEmailConstraint(error.constraint) || error.message === EMAIL_UNAVAILABLE;
  // any other wrapper that still carries the database's own «Message: `email_unavailable`»
  return pgMessage(error instanceof Error ? error : new Error(typeof error.message === 'string' ? error.message : '')) === EMAIL_UNAVAILABLE;
}

export function isEmailUnavailable(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4; depth++) {
    const found = bag(current);
    if (!found) return false;
    if (saysEmailClash(found)) return true;
    current = found.cause;
  }
  return false;
}
