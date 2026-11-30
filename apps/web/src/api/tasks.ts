import { API_BASE, request } from './http';
import type { Approvals, Board, MyTask, ReviewItem, TaskDetail, TaskStatus, WorkOverview, Period } from './types';

/* The tasks of a project's PUBLISHED plan as a list / board, and the moves between states (apps/api/src/tasks). The server decides who may
   do what and answers every move with the WHOLE board; the page only shows the buttons the server allows. */

const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/tasks`;

export const getBoard = async (projectId: string): Promise<Board> => (await request<{ board: Board }>('GET', base(projectId))).board;

/** `reason` only when a task in review is sent back (it is required then). */
export const setTaskStatus = async (projectId: string, taskId: string, to: TaskStatus, reason?: string): Promise<Board> =>
  (await request<{ board: Board }>('POST', `${base(projectId)}/${encodeURIComponent(taskId)}/status`, { body: reason === undefined ? { to } : { to, reason } })).board;

// ---- one task in full (TA-06), comments (TA-07), files (TA-08), «Görevlerim» (TA-09), the review queue (TA-11)
const taskUrl = (projectId: string, taskId: string) => `${base(projectId)}/${encodeURIComponent(taskId)}`;

export const getTask = (projectId: string, taskId: string) => request<TaskDetail>('GET', taskUrl(projectId, taskId));
export const addComment = (projectId: string, taskId: string, body: string) => request<TaskDetail>('POST', `${taskUrl(projectId, taskId)}/comments`, { body: { body } });

/** The file travels as it is (raw bytes), its name in a header; the server checks its content, size and name. */
export const uploadAttachment = (projectId: string, taskId: string, file: File) =>
  request<TaskDetail>('POST', `${taskUrl(projectId, taskId)}/attachments`, { raw: { body: file, contentType: 'application/octet-stream', headers: { 'X-File-Name': encodeURIComponent(file.name) } } });
export const removeAttachment = (projectId: string, taskId: string, attachmentId: string) => request<TaskDetail>('DELETE', `${taskUrl(projectId, taskId)}/attachments/${encodeURIComponent(attachmentId)}`);
/** A plain link: the browser downloads it with the session cookie; the server always sends it as an attachment. */
export const attachmentUrl = (projectId: string, taskId: string, attachmentId: string) => `${API_BASE}${taskUrl(projectId, taskId)}/attachments/${encodeURIComponent(attachmentId)}`;

export const getMyTasks = async (): Promise<MyTask[]> => (await request<{ tasks: MyTask[] }>('GET', '/my/tasks')).tasks;
export const getReviewQueue = async (): Promise<ReviewItem[]> => (await request<{ items: ReviewItem[] }>('GET', '/review-queue')).items;

export const getApprovals = (period: Period): Promise<Approvals> => request<Approvals>('GET', `/overview/approvals?period=${period}`);
export const getWorkOverview = async (): Promise<WorkOverview> => request<WorkOverview>('GET', '/overview');
