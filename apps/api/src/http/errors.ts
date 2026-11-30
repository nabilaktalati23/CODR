import { z } from 'zod';

/* An error that is MEANT for the client: a stable machine code and a fixed sentence written by us (never built from user input, a
   database message or a stack). The central handler sends it as `{ error: { code, message, … } }`. Anything else thrown becomes a
   generic answer, see app.ts. */
export class ApiHttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly headers: Record<string, string>;
  readonly fields: Array<{ field: string; code: string }> | undefined;

  constructor(status: number, code: string, message: string, options: { headers?: Record<string, string>; fields?: Array<{ field: string; code: string }> } = {}) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
    this.code = code;
    this.headers = options.headers ?? {};
    this.fields = options.fields;
  }
}

/** Validates a request body. On failure the answer lists WHICH fields are wrong and why (a code), never the values sent. */
export function parseBody<S extends z.ZodType>(schema: S, body: unknown): z.infer<S> {
  const parsed = schema.safeParse(body ?? {});
  if (parsed.success) return parsed.data;
  throw new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', {
    fields: parsed.error.issues.map((issue) => ({ field: issue.path.join('.') || '(body)', code: issue.code })),
  });
}
