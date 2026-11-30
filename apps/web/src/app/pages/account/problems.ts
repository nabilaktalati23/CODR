import { HttpError } from '../../../api';
import type { MessageKey } from '../../../i18n';

/* What the person is told when an account step fails: by KIND of failure and by the server's password-rule CODES — never the server's
   own sentence. */

const PASSWORD_CODES: Record<string, MessageKey> = {
  too_short: 'account.errTooShort',
  too_long: 'account.errTooLong',
  too_common: 'account.errTooCommon',
  too_repetitive: 'account.errTooRepetitive',
  contains_identity: 'account.errContainsIdentity',
  same_as_current: 'account.errSameAsCurrent',
};

/** The first password-rule problem of a 400 answer, as a message key (or null when the answer is not about the password). */
export function passwordProblem(error: unknown): MessageKey | null {
  if (!(error instanceof HttpError)) return null;
  const issue = error.fields.find((f) => f.field === 'password');
  return issue ? (PASSWORD_CODES[issue.code] ?? 'auth.errors.generic') : null;
}

/** «This link is not valid»: the server gives the SAME answer for unknown, used, expired and wrong-kind links. */
export const isInvalidLink = (error: unknown): boolean => error instanceof HttpError && error.code === 'invalid_link';

export type Problem = { key: MessageKey; params?: Record<string, string | number> };

export function describe(error: unknown): Problem {
  if (error instanceof HttpError) {
    if (error.isNetwork || (error.code === 'unexpected_response' && error.status >= 500)) return { key: 'auth.errors.network' };
    if (error.status === 429) return { key: 'account.errWait', params: { minutes: Math.max(1, Math.ceil((error.retryAfterSeconds ?? 60) / 60)) } };
  }
  return { key: 'auth.errors.generic' };
}
