import { z } from 'zod';
import { fail, shape } from '../projects/validation.js';
import { STATUSES, type Status } from './moves.js';

/* A move: where the task goes, and — only when it is sent back — why. Two steps like everywhere: zod checks the SHAPE (no unknown keys),
   then the VALUES. Whether the move is allowed at all is the service's job. */

export type MoveInput = { to: Status; reason: string | null };

export function parseMoveInput(body: unknown): MoveInput {
  const input = shape(z.object({ to: z.enum(STATUSES), reason: z.string().max(5000).nullable().optional() }).strict(), body);
  const reason = input.reason === undefined || input.reason === null ? null : input.reason.trim();
  if (reason !== null && reason.length > 500) return fail([{ field: 'reason', code: 'too_long' }]);
  return { to: input.to, reason: reason === '' ? null : reason };
}

/** A comment: a text of 1–2000 characters (D-33). */
export function parseComment(body: unknown): string {
  const input = shape(z.object({ body: z.string().max(10000) }).strict(), body);
  const text = input.body.trim();
  if (text === '') return fail([{ field: 'body', code: 'required' }]);
  if (text.length > 2000) return fail([{ field: 'body', code: 'too_long' }]);
  return text;
}
