import { z } from 'zod';
import { fail, shape, UUID, type Issue } from '../projects/validation.js';

/* A release (RV-01b). zod checks the SHAPE, then the values are checked by hand like everywhere else. */

export type ReleaseInput = { title: string; notes: string | null };
export type ReleasePatch = { title?: string; notes?: string | null };

const releaseShape = z.object({ title: z.string().max(2000), notes: z.string().max(20000).nullable() }).strict();

function title(value: string, issues: Issue[]): string {
  const trimmed = value.trim();
  if (trimmed === '') issues.push({ field: 'title', code: 'required' });
  else if (trimmed.length > 200) issues.push({ field: 'title', code: 'too_long' });
  return trimmed;
}
function notes(value: string | null, issues: Issue[]): string | null {
  const trimmed = value?.trim() ?? '';
  if (trimmed.length > 4000) issues.push({ field: 'notes', code: 'too_long' });
  return trimmed === '' ? null : trimmed;
}

export function parseReleaseCreate(body: unknown): ReleaseInput {
  const input = shape(releaseShape.partial({ notes: true }), body);
  const issues: Issue[] = [];
  const out = { title: title(input.title, issues), notes: notes(input.notes ?? null, issues) };
  if (issues.length > 0) fail(issues);
  return out;
}

export function parseReleasePatch(body: unknown): ReleasePatch {
  const input = shape(releaseShape.partial(), body);
  if (Object.keys(input).length === 0) return fail([{ field: '(body)', code: 'nothing_to_change' }]);
  const issues: Issue[] = [];
  const out: ReleasePatch = {};
  if (input.title !== undefined) out.title = title(input.title, issues);
  if (input.notes !== undefined) out.notes = notes(input.notes, issues);
  if (issues.length > 0) fail(issues);
  return out;
}

/** The files the manager chose to put in the published release by name (RV-03). Nothing is included unless it is listed here. */
export function parsePublish(body: unknown): { fileIds: string[] } {
  const input = shape(z.object({ fileIds: z.array(z.string().max(64)).max(100) }).strict().partial(), body ?? {});
  const issues: Issue[] = [];
  const fileIds = [...new Set(input.fileIds ?? [])];
  for (const value of fileIds) if (!UUID.test(value)) issues.push({ field: 'fileIds', code: 'invalid_id' });
  if (issues.length > 0) fail(issues);
  return { fileIds };
}
