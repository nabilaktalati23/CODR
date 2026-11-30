/* The task workflow (docs/decisions.md D-28, D-29), as ONE pure function so the API, its tests and the screen all agree on it.

     Yapılacak (todo) ⇄ Devam Ediyor (in_progress) → İncelemede (in_review) → Tamamlandı (done)
                                  ↑___________________________|   (sent back WITH a reason)

   - starting a task, or putting it back to «todo»: its assignee, or the project's manager / the Owner;
   - sending it for review: its assignee ONLY (the manager does not submit work for somebody else);
   - nobody approves a task they are assigned to themselves (D-37): somebody else with manager rights does;
   - approving it (→ done) or sending it back (→ in progress, a reason is required): the manager / the Owner ONLY;
   - a task cannot START while something it depends on is not done;
   - nothing moves unless the board is open (the project is active).
   The database refuses every move outside these five pairs on its own (migration task_workflow). */

export const STATUSES = ['todo', 'in_progress', 'in_review', 'done'] as const;
export type Status = (typeof STATUSES)[number];
export type Move = { to: Status; reasonRequired: boolean };

/** The five pairs that exist at all, whoever asks. */
const PAIRS: ReadonlyArray<readonly [Status, Status]> = [
  ['todo', 'in_progress'],
  ['in_progress', 'todo'],
  ['in_progress', 'in_review'],
  ['in_review', 'done'],
  ['in_review', 'in_progress'],
];
export const isLegalPair = (from: Status, to: Status): boolean => PAIRS.some(([a, b]) => a === from && b === to);

export type Who = { isAssignee: boolean; isManager: boolean };

/** Is this person allowed to make this (legal) move — before looking at dependencies? */
export function mayMove(who: Who, from: Status, to: Status): boolean {
  if (!isLegalPair(from, to)) return false;
  if (to === 'in_review') return who.isAssignee;
  if (to === 'done') return who.isManager && !who.isAssignee; // nobody approves their own work
  if (from === 'in_review') return who.isManager; // send back
  return who.isAssignee || who.isManager; // start / put back
}

/** What THIS person may do with a task right now. An unfinished dependency blocks starting, nothing else. */
export function movesFor(who: Who, from: Status, openDependencies: number, boardOpen: boolean): Move[] {
  if (!boardOpen) return [];
  return PAIRS.filter(([a, b]) => a === from && mayMove(who, a, b) && !(a === 'todo' && b === 'in_progress' && openDependencies > 0)).map(([, to]) => ({ to, reasonRequired: from === 'in_review' && to === 'in_progress' }));
}
