import { request } from './http';
import type { ChecklistInput, DeliveryView } from './types';

/* «Teslimat Merkezi» (apps/api/src/delivery): the checklist of a project and its readiness. The server decides who may change an item
   and whether the project is ready; every change is answered with the WHOLE view. */

const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/delivery`;

export const getDelivery = (projectId: string) => request<DeliveryView>('GET', base(projectId));
export const addChecklistItem = (projectId: string, input: ChecklistInput) => request<DeliveryView>('POST', `${base(projectId)}/items`, { body: input });
export const tickChecklistItem = (projectId: string, itemId: string, done: boolean) => request<DeliveryView>('PATCH', `${base(projectId)}/items/${encodeURIComponent(itemId)}`, { body: { done } });
export const removeChecklistItem = (projectId: string, itemId: string) => request<DeliveryView>('DELETE', `${base(projectId)}/items/${encodeURIComponent(itemId)}`);
