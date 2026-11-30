/* What the server sends and expects. These mirror apps/api/src/platform and apps/api/src/auth: a change there is a change here. */

export type Language = 'tr' | 'en' | 'ar';
export type CompanyStatus = 'active' | 'frozen' | 'expired';
export type AccountState = 'invited' | 'active' | 'disabled';
export const MAX_SEATS = 15;

export type Company = {
  id: string;
  name: string;
  status: CompanyStatus;
  /** yyyy-mm-dd */
  subscriptionStart: string;
  subscriptionEnd: string;
  seatCap: number;
  seatsUsed: number;
  /** The company's Owner/Admin (the platform administrator never sees anyone else). */
  owner: { name: string; email: string; state: AccountState } | null;
  language: Language;
  statusReason: string | null;
  statusChangedAt: string | null;
  createdAt: string;
};

export type NewCompanyInput = {
  name: string;
  ownerName: string;
  ownerEmail: string;
  seatCap: number;
  subscriptionStart: string;
  subscriptionEnd: string;
  language: Language;
};

export type CompanyPatch = Partial<Pick<NewCompanyInput, 'name' | 'seatCap' | 'subscriptionStart' | 'subscriptionEnd' | 'language'>>;

/** What happened to the e-mail with the activation link. The link itself is never returned: it exists only in the e-mail. */
export type InvitationResult = { sentTo: string; expiresAt: string | null; delivered: boolean };

export type Overview = {
  companies: { total: number; active: number; frozen: number; expired: number };
  seats: { used: number; capacity: number };
  ownersNotActivated: number;
  endingSoon: Array<{ id: string; name: string; subscriptionEnd: string; daysLeft: number }>;
};

export type AuditItem = {
  id: string;
  at: string;
  actorKind: 'platform_admin' | 'user' | 'system';
  actorId: string | null;
  companyId: string | null;
  action: string;
  targetKind: string | null;
  targetId: string | null;
  details: unknown;
};

export type UserRole = 'owner' | 'pm' | 'developer';

export type Session =
  | { kind: 'platform_admin'; admin: { id: string; name: string; email: string } }
  | { kind: 'user'; user: { id: string; name: string; email: string; role: UserRole }; company: { id: string; name: string; language: Language } };

export type LinkInfo = {
  purpose: 'activation' | 'member_invite' | 'password_reset';
  kind: 'member' | 'platform_admin';
  name: string;
  email: string;
  company: { name: string } | null;
  language: Language;
};

export type MemberState = 'invited' | 'active' | 'disabled';
export type Member = { id: string; name: string; email: string; role: UserRole; state: MemberState; lastLoginAt: string | null; createdAt: string };
export type MemberList = { members: Member[]; seats: { used: number; cap: number } };
export type InviteMemberInput = { name: string; email: string; role: 'pm' | 'developer' };

export type ProjectStatus = 'draft' | 'active' | 'archived';
/** One row of the project list (apps/api/src/projects/service.ts). Only the projects this person may see are ever sent. */
export type ProjectSummary = {
  id: string;
  key: string;
  name: string;
  status: ProjectStatus;
  client: { id: string; name: string } | null;
  manager: { id: string; name: string };
  /** the manager plus the members */
  teamSize: number;
  /** yyyy-mm-dd */
  dueDate: string | null;
  publishedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
};
export type NewProjectInput = { key: string; name: string; description?: string; clientId?: string; managerId?: string; dueDate?: string };
export type ClientSummary = { id: string; name: string; contactName: string | null; contactEmail: string | null; note: string | null; projectCount: number; createdAt: string };

export type Person = { id: string; name: string; email: string; role: UserRole };
/** One project with its team (apps/api/src/projects/service.ts). `canManage`: THIS person may edit, archive and change the team. */
export type ProjectDetail = ProjectSummary & {
  description: string | null;
  createdBy: { id: string; name: string };
  team: { manager: Person; members: Person[] };
  canManage: boolean;
};
/** Only what changes is sent; `null` clears an optional field. */
export type ProjectPatch = { name?: string; description?: string | null; clientId?: string | null; dueDate?: string | null; managerId?: string };
export type ClientInput = { name: string; contactName?: string | null; contactEmail?: string | null; note?: string | null };
export type ClientPatch = Partial<ClientInput>;

export type TaskPriority = 'low' | 'medium' | 'high';
export type PlanArea = 'fe' | 'be' | 'db' | 'ts';
/** The catalogue of ready-made templates (apps/api/src/blueprints): fixed system content, the same for every company. */
export type BlueprintSummary = { key: string; name: string; description: string; moduleCount: number; taskCount: number; modules: Array<{ key: string; name: string; taskCount: number }> };
export type BlueprintDetail = Omit<BlueprintSummary, 'modules'> & {
  modules: Array<{ key: string; name: string; description: string; tasks: Array<{ key: string; title: string; area: PlanArea; priority: TaskPriority; acceptanceCriteria: string }> }>;
};
export type PlanTask = {
  id: string;
  title: string;
  description: string | null;
  priority: TaskPriority;
  area: PlanArea;
  acceptanceCriteria: string | null;
  position: number;
  /** The ONE person the task is given to, by hand (a member of the project team); null = not assigned yet. */
  assignee: { id: string; name: string } | null;
  /** ids of the tasks that must be finished first */
  dependsOn: string[];
};
export type PlanModule = { id: string; key: string | null; name: string; description: string | null; position: number; tasks: PlanTask[] };
/** A project's plan: its modules and the tasks inside them. */
export type Plan = {
  modules: PlanModule[];
  taskCount: number;
  /** The numbered copy taken when the plan was published; null while the project is still a draft. */
  version: { number: number; publishedAt: string; publishedBy: { id: string; name: string } } | null;
};

/** One single module of the fixed catalogue (apps/api/src/blueprints/catalogue.ts), as offered when adding a module to a plan. */
export type CatalogueModule = { key: string; group: string; name: string; description: string; taskCount: number; tasks: Array<{ title: string; area: PlanArea; priority: TaskPriority }> };
export type TaskInput = { title: string; area: PlanArea; priority?: TaskPriority; description?: string | null; acceptanceCriteria?: string | null };
export type TaskPatch = { title?: string; area?: PlanArea; priority?: TaskPriority; description?: string | null; acceptanceCriteria?: string | null; assigneeId?: string | null };
export type PublishProblem = { code: 'no_modules' | 'empty_module' | 'task_no_criteria' | 'task_no_assignee'; moduleId?: string; taskId?: string };
export type PublishCheck = { ready: boolean; problems: PublishProblem[]; modules: number; tasks: number };

/** Where a task of a published plan stands (D-28). */
export type TaskStatus = 'todo' | 'in_progress' | 'in_review' | 'done';
export type TaskMove = { to: TaskStatus; reasonRequired: boolean };
export type BoardTask = {
  id: string;
  title: string;
  description: string | null;
  priority: TaskPriority;
  area: PlanArea;
  acceptanceCriteria: string | null;
  status: TaskStatus;
  statusChangedAt: string;
  returnedReason: string | null;
  approvedAt: string | null;
  approvedBy: { id: string; name: string } | null;
  module: { id: string; name: string };
  assignee: { id: string; name: string } | null;
  dependsOn: Array<{ id: string; title: string; status: TaskStatus }>;
  /** What THIS person may do with the task right now — decided by the server, never guessed by the page. */
  moves: TaskMove[];
};
/** 'not_published': the plan is still being planned · 'open': tasks can move · 'closed': the project is archived, view only. */
export type Board = { state: 'not_published' | 'open' | 'closed'; tasks: BoardTask[] };

/** One line of a task's timeline (D-33): a move, a comment, a file added or removed. Never edited, never deleted. */
export type TaskEventView = {
  id: string;
  kind: 'status' | 'comment' | 'attachment';
  actor: { id: string; name: string };
  createdAt: string;
  body: string | null;
  from: TaskStatus | null;
  to: TaskStatus | null;
  fileName: string | null;
  fileAdded: boolean | null;
};
export type TaskAttachmentView = { id: string; fileName: string; contentType: string; sizeBytes: number; uploadedBy: { id: string; name: string }; createdAt: string; canDelete: boolean };
/** A task in full. `can` says what THIS person may do now; the server checks again. */
export type TaskDetail = {
  project: { id: string; key: string; name: string; status: ProjectStatus };
  task: BoardTask;
  events: TaskEventView[];
  attachments: TaskAttachmentView[];
  can: { comment: boolean; attach: boolean };
};
export type MyTask = {
  id: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  area: PlanArea;
  statusChangedAt: string;
  returnedReason: string | null;
  module: { id: string; name: string };
  project: { id: string; key: string; name: string };
  waitingFor: string[];
  moves: TaskMove[];
};
export type ReviewItem = {
  id: string;
  title: string;
  acceptanceCriteria: string | null;
  statusChangedAt: string;
  area: PlanArea;
  priority: TaskPriority;
  module: { id: string; name: string };
  project: { id: string; key: string; name: string };
  assignee: { id: string; name: string } | null;
  moves: TaskMove[];
};

/** The figures of «Genel Bakış» (GET /overview): counted by the server over the active projects this person sees (D-38). */
export type WorkOverview = {
  projects: { active: number; overdue: number };
  tasks: { total: number; todo: number; inProgress: number; inReview: number; done: number; percent: number | null };
  areas: Array<{ area: PlanArea; total: number; done: number; percent: number | null }>;
  review: { waiting: number; oldestSince: string | null };
  overdue: Array<{ id: string; key: string; name: string; dueDate: string; openTasks: number }>;
  health: Array<{ id: string; key: string; name: string; client: string | null; done: number; total: number; percent: number | null; dueDate: string | null; overdue: boolean }>;
  activity: Array<{
    id: string;
    kind: 'status' | 'comment' | 'attachment';
    at: string;
    actor: { id: string; name: string };
    task: { id: string; title: string };
    project: { id: string; key: string };
    from: TaskStatus | null;
    to: TaskStatus | null;
    fileAdded: boolean | null;
  }>;
  mine: { open: number; inReview: number; returned: number };
  /** approvals in the last 7 days and in the 7 days before (a real count, D-41) */
  week: { approved: number; approvedBefore: number };
};

/** «Onay eğilimi» (GET /overview/approvals?period=): real approvals per bucket, oldest first — hourly for `day`, daily for `week` and `month`. */
export type Period = 'day' | 'week' | 'month';
export type Approvals = { period: Period; total: number; buckets: Array<{ at: string; approved: number }> };

/** «Teslimat Merkezi» (GET /projects/:id/delivery): the delivery checklist and whether the project is ready — computed by the server (D-40). */
export type ChecklistKind = 'test' | 'document' | 'file' | 'other';
export type ChecklistItem = {
  id: string;
  kind: ChecklistKind;
  title: string;
  required: boolean;
  done: boolean;
  module: { id: string; name: string } | null;
  doneBy: { id: string; name: string } | null;
  doneAt: string | null;
  createdAt: string;
};
export type ReadinessReason =
  | { code: 'no_tasks' }
  | { code: 'tasks_open'; moduleId: string; moduleName: string; open: number; total: number }
  | { code: 'no_checklist' }
  | { code: 'item_missing'; itemId: string; kind: ChecklistKind; title: string; moduleId: string | null };
export type DeliveryView = {
  project: { id: string; key: string; name: string; status: ProjectStatus };
  modules: Array<{ id: string; name: string }>;
  items: ChecklistItem[];
  readiness: { ready: boolean; reasons: ReadinessReason[]; tasks: { total: number; done: number }; requirements: { required: number; requiredDone: number } };
  can: { edit: boolean };
};
export type ChecklistInput = { kind: ChecklistKind; title: string; required: boolean; moduleId: string | null };

/** Releases (GET /projects/:id/releases…): a numbered, frozen version of a project (D-42). */
export type ReleaseSummary = {
  id: string;
  state: 'draft' | 'published';
  /** «v1.0», «v1.1» … null while a draft */
  label: string | null;
  title: string;
  notes: string | null;
  createdAt: string;
  createdBy: { id: string; name: string };
  publishedAt: string | null;
  publishedBy: { id: string; name: string } | null;
};
export type ReleaseSnapshot = {
  version: 1;
  capturedAt: string;
  project: { key: string; name: string };
  release: { title: string; notes: string | null };
  readiness: { tasks: { total: number; done: number }; requirements: { required: number; requiredDone: number } };
  modules: Array<{ name: string; tasks: Array<{ title: string; area: string; approvedAt: string | null }> }>;
  requirements: Array<{ kind: ChecklistKind; title: string; required: boolean; done: boolean; doneAt: string | null; module: string | null }>;
  files: Array<{ task: string; name: string; contentType: string; sizeBytes: number }>;
};
export type ReleaseCan = { create: boolean; edit: boolean; publish: boolean };
export type ReleaseList = { project: { id: string; key: string; name: string; status: ProjectStatus }; releases: ReleaseSummary[]; can: ReleaseCan };
export type ReleaseDetail = {
  project: { id: string; key: string; name: string; status: ProjectStatus };
  release: ReleaseSummary;
  /** a published release: its frozen snapshot; a draft: what it would contain if it were published right now */
  snapshot: ReleaseSnapshot;
  draft: { readiness: DeliveryView['readiness']; files: Array<{ id: string; task: string; name: string; contentType: string; sizeBytes: number }> } | null;
  can: ReleaseCan;
};
