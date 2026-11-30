export type ApiErrorCode = 'network' | 'not_found' | 'validation';

/** One field problem, keyed by the NewCompanyInput field name; `code` is translated by the screen. */
export type FieldIssue = { field: string; code: 'required' | 'invalid_email' | 'seat_cap_range' | 'date_order' | 'invalid_date' | 'email_taken' | 'already_active' };

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly issues: FieldIssue[];

  constructor(code: ApiErrorCode, issues: FieldIssue[] = []) {
    super(`ApiError: ${code}`);
    this.name = 'ApiError';
    this.code = code;
    this.issues = issues;
  }
}
