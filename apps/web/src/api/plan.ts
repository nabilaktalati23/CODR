import { request } from './http';
import type { CatalogueModule, Plan, PublishCheck, TaskInput, TaskPatch } from './types';

/* The plan EDITOR of a project (apps/api/src/plan): modules and tasks, their order, dependencies, who each task is given to, and publishing.
   Only the project's manager or the Owner/Admin may change anything, only while the project is a draft; every call answers with the WHOLE
   plan after the change. The server checks all of it — hiding a button is only courtesy. */

const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}`;
const plan = async (call: Promise<{ plan: Plan }>): Promise<Plan> => (await call).plan;
const enc = encodeURIComponent;

export const listModuleCatalogue = async (): Promise<CatalogueModule[]> => (await request<{ modules: CatalogueModule[] }>('GET', '/modules')).modules;

export const addCatalogueModule = (projectId: string, catalogueKey: string) => plan(request('POST', `${base(projectId)}/modules`, { body: { catalogueKey } }));
export const addCustomModule = (projectId: string, input: { name: string; description?: string | null }) => plan(request('POST', `${base(projectId)}/modules`, { body: input }));
export const updateModule = (projectId: string, moduleId: string, patch: { name?: string; description?: string | null }) => plan(request('PATCH', `${base(projectId)}/modules/${enc(moduleId)}`, { body: patch }));
export const moveModule = (projectId: string, moduleId: string, direction: 'up' | 'down') => plan(request('POST', `${base(projectId)}/modules/${enc(moduleId)}/move`, { body: { direction } }));
export const removeModule = (projectId: string, moduleId: string) => plan(request('DELETE', `${base(projectId)}/modules/${enc(moduleId)}`));

export const addTask = (projectId: string, moduleId: string, input: TaskInput) => plan(request('POST', `${base(projectId)}/modules/${enc(moduleId)}/tasks`, { body: input }));
export const updateTask = (projectId: string, taskId: string, patch: TaskPatch) => plan(request('PATCH', `${base(projectId)}/tasks/${enc(taskId)}`, { body: patch }));
export const moveTask = (projectId: string, taskId: string, direction: 'up' | 'down') => plan(request('POST', `${base(projectId)}/tasks/${enc(taskId)}/move`, { body: { direction } }));
export const removeTask = (projectId: string, taskId: string) => plan(request('DELETE', `${base(projectId)}/tasks/${enc(taskId)}`));
/** REPLACES what the task depends on (an empty list clears it). Loops are refused. */
export const setDependencies = (projectId: string, taskId: string, dependsOn: string[]) => plan(request('PUT', `${base(projectId)}/tasks/${enc(taskId)}/dependencies`, { body: { dependsOn } }));

/** What would stop the plan from being published, for the project's manager / the Owner. */
export const getPublishCheck = async (projectId: string): Promise<PublishCheck> => (await request<{ check: PublishCheck }>('GET', `${base(projectId)}/publish-check`)).check;
/** Locks the plan for good, makes the project active and stores numbered version 1. */
export const publishPlan = (projectId: string) => plan(request('POST', `${base(projectId)}/publish`));
