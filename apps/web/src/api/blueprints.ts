import { request } from './http';
import type { BlueprintDetail, BlueprintSummary, Plan } from './types';

/* The Blueprint catalogue and a project's plan (apps/api/src/blueprints). The catalogue is for the Owner/Admin and PMs; the plan is for
   whoever may see the project; applying a Blueprint is for the project's manager or the Owner/Admin — the server checks all of it. */

export const listBlueprints = async (): Promise<BlueprintSummary[]> => (await request<{ blueprints: BlueprintSummary[] }>('GET', '/blueprints')).blueprints;
export const getBlueprint = async (key: string): Promise<BlueprintDetail> => (await request<{ blueprint: BlueprintDetail }>('GET', `/blueprints/${encodeURIComponent(key)}`)).blueprint;
export const getProjectPlan = async (projectId: string): Promise<Plan> => (await request<{ plan: Plan }>('GET', `/projects/${encodeURIComponent(projectId)}/plan`)).plan;
/** COPIES the template into the project's empty draft plan; the template never changes. */
export const applyBlueprint = async (projectId: string, blueprintKey: string): Promise<Plan> =>
  (await request<{ plan: Plan }>('POST', `/projects/${encodeURIComponent(projectId)}/blueprint`, { body: { blueprintKey } })).plan;
