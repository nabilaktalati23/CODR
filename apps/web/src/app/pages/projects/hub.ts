import { useOutletContext } from 'react-router';
import type { Person, Plan, ProjectDetail } from '../../../api';
import type { Problem } from '../company/problems';

/* What the project hub shares with its tabs (PR-15): the ONE project they all talk about, loaded once by the hub, and the few things a tab
   needs to report back (a message, a problem, a changed project). Every tab therefore stays in the same project scope. */
export type HubContext = {
  project: ProjectDetail;
  /** the Owner/Admin or the manager, and the project is not archived */
  canEdit: boolean;
  busy: boolean;
  replace: (project: ProjectDetail) => void;
  notify: (message: string) => void;
  fail: (problem: Problem | null) => void;
  removeMember: (person: Person) => void;
  published: (plan: Plan) => void;
};
export const useHub = () => useOutletContext<HubContext>();
