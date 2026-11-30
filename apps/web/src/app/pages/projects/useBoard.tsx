import { useCallback, useState, type FormEvent } from 'react';
import { getBoard, setTaskStatus, type Board, type TaskMove, type TaskStatus } from '../../../api';
import { Button } from '../../../components/Button';
import { Dialog } from '../../../components/Dialog';
import { FormField } from '../../../components/FormField';
import { useT, type MessageKey } from '../../../i18n';
import { describe, fieldProblems, type Problem } from '../company/problems';
import { useRemote } from '../../useRemote';
import { TextArea } from './TextArea';
import styles from './Tasks.module.css';

export const STATUS_LABEL: Record<TaskStatus, MessageKey> = { todo: 'status.todo', in_progress: 'status.inProgress', in_review: 'status.inReview', done: 'status.done' };
const ACTION: Record<string, MessageKey> = {
  'todo>in_progress': 'tasks.start',
  'in_progress>todo': 'tasks.putBack',
  'in_progress>in_review': 'tasks.submit',
  'in_review>done': 'tasks.approve',
  'in_review>in_progress': 'tasks.sendBack',
};

/** What a move needs to know about the task it moves. */
export type Movable = { id: string; title: string; status: TaskStatus; moves: TaskMove[] };

/* The moves of tasks, shared by every screen that has them: the list, the Kanban, a task's own page, «Görevlerim» and the review queue.
   The server decides what each person may do with each task and answers every move with the board of the project; this hook carries the
   answer to the screen (`apply`) and re-reads the truth when a task changed under our feet (`refresh`). Approving is final, so it asks;
   sending back needs a reason, so it opens a small form. */
export function useMoves(projectIdOf: (task: Movable) => string, apply: (board: Board) => void, refresh: () => Promise<void>) {
  const { t } = useT();
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<{ kind: 'approve' | 'sendBack'; task: Movable } | null>(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<MessageKey | null>(null);

  async function move(task: Movable, to: TaskStatus, why?: string): Promise<boolean> {
    setBusy(true);
    setProblem(null);
    setMessage('');
    try {
      apply(await setTaskStatus(projectIdOf(task), task.id, to, why));
      setMessage(t('tasks.moved', { name: task.title, status: t(STATUS_LABEL[to]) }));
      return true;
    } catch (error) {
      const own = fieldProblems(error, ['to', 'reason', 'project', 'task']);
      setProblem(describe(error));
      if (own.reason) setReasonError(own.reason as MessageKey);
      // the task changed under our feet: show what is true now
      if (Object.values(own).includes('tasks.errAlreadyChanged')) await refresh().catch(() => undefined);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const start = (task: Movable, to: TaskStatus, reasonRequired: boolean) => {
    if (to === 'done') return setConfirming({ kind: 'approve', task });
    if (reasonRequired) {
      setReason('');
      setReasonError(null);
      return setConfirming({ kind: 'sendBack', task });
    }
    void move(task, to);
  };

  /** The buttons THIS person may press on a task — exactly the moves the server listed. */
  const buttons = (task: Movable) =>
    task.moves.length === 0 ? null : (
      <div className={styles.moves}>
        {task.moves.map((m) => {
          const action = t(ACTION[`${task.status}>${m.to}`] ?? 'tasks.start');
          return (
            <Button key={m.to} variant="outline" disabled={busy} aria-label={t('tasks.actionFor', { action, name: task.title })} onClick={() => start(task, m.to, m.reasonRequired)}>
              {action}
            </Button>
          );
        })}
      </div>
    );

  async function submitReason(event: FormEvent) {
    event.preventDefault();
    if (confirming?.kind !== 'sendBack' || busy) return;
    if (reason.trim() === '') return void setReasonError('auth.errors.required');
    if (reason.trim().length > 500) return void setReasonError('company.errTooLong');
    setReasonError(null);
    if (await move(confirming.task, 'in_progress', reason.trim())) setConfirming(null);
  }

  const dialogs = (
    <>
      <Dialog
        open={confirming?.kind === 'approve'}
        onClose={() => !busy && setConfirming(null)}
        alert
        title={t('tasks.approveTitle')}
        description={confirming?.kind === 'approve' ? t('tasks.approveBody', { name: confirming.task.title }) : undefined}
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirming(null)} disabled={busy} data-autofocus>
              {t('company.cancel')}
            </Button>
            <Button
              loading={busy}
              onClick={async () => {
                if (confirming?.kind !== 'approve') return;
                if (await move(confirming.task, 'done')) setConfirming(null);
              }}
            >
              {t('tasks.approve')}
            </Button>
          </>
        }
      />
      <Dialog
        open={confirming?.kind === 'sendBack'}
        onClose={() => !busy && setConfirming(null)}
        title={t('tasks.sendBackTitle')}
        description={confirming?.kind === 'sendBack' ? t('tasks.sendBackBody', { name: confirming.task.title }) : undefined}
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirming(null)} disabled={busy}>
              {t('company.cancel')}
            </Button>
            <Button type="submit" form="send-back-form" loading={busy}>
              {t('tasks.sendBack')}
            </Button>
          </>
        }
      >
        <form id="send-back-form" noValidate onSubmit={submitReason}>
          <FormField label={t('tasks.fieldReason')} required error={reasonError ? t(reasonError) : undefined}>
            <TextArea name="reason" rows={3} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} />
          </FormField>
        </form>
      </Dialog>
    </>
  );

  return { message, problem, busy, buttons, dialogs };
}

/** The board of one project, for the list and the Kanban. */
export function useBoard(projectId: string) {
  const load = useCallback(() => getBoard(projectId), [projectId]);
  const { state } = useRemote(load);
  const [local, setLocal] = useState<{ base: Board; board: Board } | null>(null);
  const loaded = state.status === 'ready' ? state.data : null;
  const board = loaded ? (local && local.base === loaded ? local.board : loaded) : null;
  const moves = useMoves(
    () => projectId,
    (next) => loaded && setLocal({ base: loaded, board: next }),
    async () => {
      const fresh = await getBoard(projectId);
      if (loaded) setLocal({ base: loaded, board: fresh });
    },
  );
  return { state, board, ...moves };
}
