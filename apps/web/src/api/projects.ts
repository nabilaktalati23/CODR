import { request } from './http';
import type { ClientInput, ClientPatch, ClientSummary, NewProjectInput, ProjectDetail, ProjectPatch, ProjectSummary } from './types';

/* The projects and clients of the signed-in person's own company (apps/api/src/projects). The server decides which projects a person
   may see (Owner/Admin: all; PM: those they manage or belong to; developer: those they belong to) and who may create one. */

/** Every project the person may see, archived ones included: the list filters by status on the page. */
export const listProjects = async (): Promise<ProjectSummary[]> => (await request<{ projects: ProjectSummary[] }>('GET', '/projects', { query: { status: 'all' } })).projects;

/** A PM becomes the manager of what they create; only the Owner/Admin may name another manager. */
export const createProject = async (input: NewProjectInput): Promise<ProjectSummary> => (await request<{ project: ProjectSummary }>('POST', '/projects', { body: input })).project;

/** For the Owner/Admin and PMs only (a developer gets 403). */
export const listClients = async (): Promise<ClientSummary[]> => (await request<{ clients: ClientSummary[] }>('GET', '/clients')).clients;

const project = (id: string) => `/projects/${encodeURIComponent(id)}`;
const detail = async (call: Promise<{ project: ProjectDetail }>): Promise<ProjectDetail> => (await call).project;

/** 404 = it does not exist OR this person may not see it (the server never says which). */
export const getProject = (id: string) => detail(request('GET', project(id)));
export const updateProject = (id: string, patch: ProjectPatch) => detail(request('PATCH', project(id), { body: patch }));
/** Nothing is ever deleted: a project is archived, and can be reopened. */
export const archiveProject = (id: string) => detail(request('POST', `${project(id)}/archive`));
export const reopenProject = (id: string) => detail(request('POST', `${project(id)}/reopen`));
export const addProjectMember = (id: string, userId: string) => detail(request('POST', `${project(id)}/members`, { body: { userId } }));
export const removeProjectMember = (id: string, userId: string) => detail(request('DELETE', `${project(id)}/members/${encodeURIComponent(userId)}`));

export const createClient = async (input: ClientInput): Promise<ClientSummary> => (await request<{ client: ClientSummary }>('POST', '/clients', { body: input })).client;
export const updateClient = async (id: string, patch: ClientPatch): Promise<ClientSummary> => (await request<{ client: ClientSummary }>('PATCH', `/clients/${encodeURIComponent(id)}`, { body: patch })).client;
