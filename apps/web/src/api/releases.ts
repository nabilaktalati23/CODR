import { request } from './http';
import type { ReleaseDetail, ReleaseList } from './types';

/* Releases (apps/api/src/delivery/release*.ts). The server decides who may prepare or publish and whether the project is ready (D-42);
   a published release is frozen in the database. */

const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/releases`;
const one = (projectId: string, releaseId: string) => `${base(projectId)}/${encodeURIComponent(releaseId)}`;

export const listReleases = (projectId: string) => request<ReleaseList>('GET', base(projectId));
export const getRelease = (projectId: string, releaseId: string) => request<ReleaseDetail>('GET', one(projectId, releaseId));
export const createReleaseDraft = (projectId: string, input: { title: string; notes: string | null }) => request<ReleaseDetail>('POST', base(projectId), { body: input });
export const updateReleaseDraft = (projectId: string, releaseId: string, input: { title?: string; notes?: string | null }) => request<ReleaseDetail>('PATCH', one(projectId, releaseId), { body: input });
export const discardReleaseDraft = (projectId: string, releaseId: string) => request<ReleaseList>('DELETE', one(projectId, releaseId));
export const publishRelease = (projectId: string, releaseId: string, fileIds: string[]) => request<ReleaseDetail>('POST', `${one(projectId, releaseId)}/publish`, { body: { fileIds } });
