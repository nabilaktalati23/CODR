import { HttpError } from '../../../api';
import type { MessageKey } from '../../../i18n';

/* What the person is told when a company operation fails. By KIND of failure and by the server's field CODES — never the server's own
   sentence. */

const FIELD_CODES: Record<string, MessageKey> = {
  required: 'auth.errors.required',
  invalid_email: 'auth.errors.invalidEmail',
  too_long: 'company.errTooLong',
  seat_cap_range: 'company.errSeatCapRange',
  invalid_date: 'company.errInvalidDate',
  date_order: 'company.errDateOrder',
  seat_cap_below_members: 'company.errBelowMembers',
  unchanged: 'company.errUnchanged',
  already_active: 'company.errAlreadyActive',
  // ONE general sentence for every address that cannot be used (UA-3): it never says who holds it, or whether anybody does. `email_taken` is the old
  // code, still spoken by the browser-only demo; it gets the same sentence.
  email_unavailable: 'auth.errors.emailUnavailable',
  email_taken: 'auth.errors.emailUnavailable',
  seat_cap_reached: 'team.errSeatCap',
  cannot_disable_owner: 'team.errOwner',
  invalid_role: 'team.errRole',
  invalid_key: 'projects.errKey',
  key_taken: 'projects.errKeyTaken',
  unknown_client: 'projects.errClient',
  invalid_manager: 'projects.errManager',
  name_taken: 'clients.errNameTaken',
  archived: 'projectPage.errArchived',
  unknown_user: 'editor.errUnknownUser',
  member_disabled: 'projectPage.errMember',
  is_manager: 'projectPage.errMember',
  already_member: 'projectPage.errMember',
  plan_not_empty: 'blueprint.blockedNotEmpty',
  plan_locked: 'blueprint.blockedNotDraft',
  unknown_blueprint: 'blueprint.errUnknown',
  too_many_modules: 'editor.errTooManyModules',
  too_many_tasks: 'editor.errTooManyTasks',
  unknown_module: 'editor.errUnknownModule',
  assignee_not_on_team: 'editor.errNotOnTeam',
  assignee_disabled: 'editor.errAssigneeDisabled',
  dependency_cycle: 'editor.errCycle',
  too_many: 'editor.errTooManyDeps',
  unknown_task: 'editor.errUnknownTask',
  at_edge: 'editor.errAtEdge',
  incomplete: 'editor.errIncomplete',
  member_has_tasks: 'editor.errMemberHasTasks',
  manager_has_tasks: 'editor.errManagerHasTasks',
  invalid_transition: 'tasks.errInvalidTransition',
  dependency_not_done: 'tasks.errDependency',
  board_closed: 'tasks.errBoardClosed',
  already_changed: 'tasks.errAlreadyChanged',
  not_allowed: 'tasks.errNotAllowed',
  too_large: 'taskPage.errTooLarge',
  type_not_allowed: 'taskPage.errType',
  content_mismatch: 'taskPage.errMismatch',
  invalid_name: 'taskPage.errName',
  empty_file: 'taskPage.errEmpty',
  too_many_files: 'taskPage.errTooMany',
  checklist_closed: 'delivery.errClosed',
  too_many_items: 'delivery.errTooMany',
  invalid_module: 'delivery.errModule',
  not_ready: 'release.errNotReady',
  draft_exists: 'release.errDraftExists',
  release_closed: 'release.errClosed',
  already_published: 'release.errPublished',
  invalid_file: 'release.errFile',
};

export const fieldMessage = (code: string): MessageKey => FIELD_CODES[code] ?? 'auth.errors.generic';

export type Problem = { key: MessageKey; params?: Record<string, string | number> };

/** The first field issue of a 400 answer, when it is about one of `fields`. */
export function fieldProblems(error: unknown, fields: readonly string[]): Record<string, MessageKey> {
  const found: Record<string, MessageKey> = {};
  if (error instanceof HttpError) {
    for (const issue of error.fields) if (fields.includes(issue.field) && found[issue.field] === undefined) found[issue.field] = fieldMessage(issue.code);
  }
  return found;
}

export function describe(error: unknown): Problem {
  if (error instanceof HttpError) {
    if (error.isNetwork || (error.code === 'unexpected_response' && error.status >= 500)) return { key: 'auth.errors.network' };
    if (error.status === 404) return { key: 'company.errNotFound' };
    if (error.status === 429) return { key: 'company.errResendWait', params: { minutes: Math.max(1, Math.ceil((error.retryAfterSeconds ?? 60) / 60)) } };
    const first = error.fields[0];
    if (error.status === 400 && first) return { key: fieldMessage(first.code) };
  }
  return { key: 'auth.errors.generic' };
}
