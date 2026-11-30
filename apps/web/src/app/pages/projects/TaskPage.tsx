import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { addComment, attachmentUrl, getTask, removeAttachment, uploadAttachment, type TaskAttachmentView, type TaskDetail, type TaskEventView, type TaskStatus } from '../../../api';
import AreaTag from '../../../components/AreaTag/AreaTag';
import { Badge, type BadgeTone } from '../../../components/Badge';
import { Button } from '../../../components/Button';
import { FormField } from '../../../components/FormField';
import StatusBadge, { type TaskStatus as BadgeStatus } from '../../../components/StatusBadge/StatusBadge';
import { useT, type MessageKey } from '../../../i18n';
import { formatDateTime, formatNumber } from '../../../i18n/format';
import { PageHead, Panel } from '../../ui/blocks';
import RouterButtonLink from '../../ui/RouterButtonLink';
import { useRemote } from '../../useRemote';
import { describe, fieldProblems, type Problem } from '../company/problems';
import { useHub } from './hub';
import { TextArea } from './TextArea';
import { STATUS_LABEL, useMoves } from './useBoard';
import styles from './TaskPage.module.css';

const BADGE: Record<TaskStatus, BadgeStatus> = { todo: 'todo', in_progress: 'inProgress', in_review: 'inReview', done: 'done' };
const PRIORITY_LABEL: Record<TaskDetail['task']['priority'], MessageKey> = { low: 'plan.priorityLow', medium: 'plan.priorityMedium', high: 'plan.priorityHigh' };
const PRIORITY_TONE: Record<TaskDetail['task']['priority'], BadgeTone> = { low: 'neutral', medium: 'info', high: 'orange' };
const MAX_BYTES = 5 * 1024 * 1024;
const EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf', 'txt', 'md', 'csv', 'json'];

/** «Görev» of the hub: ONE task in full — its facts, what it waits for, what this person may do with it, its timeline, comments and files. */
export function TaskPage() {
  const { taskId = '' } = useParams();
  const { project } = useHub();
  // keyed by the task so that moving from one task to another starts clean
  return <TaskView key={taskId} projectId={project.id} taskId={taskId} />;
}

function TaskView({ projectId, taskId }: { projectId: string; taskId: string }) {
  const { t, locale } = useT();
  const load = useCallback(() => getTask(projectId, taskId), [projectId, taskId]);
  const { state } = useRemote(load);
  const [local, setLocal] = useState<{ base: TaskDetail; detail: TaskDetail } | null>(null);
  const loaded = state.status === 'ready' ? state.data : null;
  const detail = loaded ? (local && local.base === loaded ? local.detail : loaded) : null;
  const show = (next: TaskDetail) => loaded && setLocal({ base: loaded, detail: next });
  const refresh = async (): Promise<void> => {
    show(await getTask(projectId, taskId));
  };
  const moves = useMoves(
    () => projectId,
    () => void refresh().catch(() => undefined),
    refresh,
  );

  useEffect(() => {
    if (detail) document.title = `${detail.task.title} — CODR`;
  }, [detail]);

  const back = `/panel/projeler/${projectId}/gorevler`;
  if (state.status === 'loading') {
    return (
      <p role="status" className={styles.muted}>
        {t('common.loading')}
      </p>
    );
  }
  if (state.status === 'failed' || !detail) {
    return (
      <>
        <PageHead title={t('taskPage.back')} lead={state.status === 'failed' && state.http === 404 ? t('taskPage.notFound') : t('overview.loadFailed')} actions={<RouterButtonLink href={back} variant="outline">{t('taskPage.back')}</RouterButtonLink>} />
      </>
    );
  }

  const { task } = detail;
  const waiting = task.dependsOn;
  return (
    <>
      <PageHead
        title={task.title}
        lead={`${detail.project.key} · ${task.module.name}`}
        badge={<StatusBadge status={BADGE[task.status]} />}
        actions={
          <RouterButtonLink href={back} variant="outline">
            {t('taskPage.back')}
          </RouterButtonLink>
        }
      />
      <p role="status" className={styles.message}>
        {moves.message}
      </p>
      <div role="alert" className={styles.alert} data-visible={moves.problem ? 'true' : undefined}>
        {moves.problem ? t(moves.problem.key, moves.problem.params) : null}
      </div>
      {detail.project.status !== 'active' ? <p className={styles.closed}>{t('taskPage.closedNote')}</p> : null}

      <div className={styles.grid}>
        <Panel title={t('taskPage.factsTitle')} icon="file">
          <dl className={styles.facts}>
            <div>
              <dt>{t('taskPage.labelStatus')}</dt>
              <dd>{t(STATUS_LABEL[task.status])}</dd>
            </div>
            <div>
              <dt>{t('taskPage.labelArea')}</dt>
              <dd>
                <AreaTag area={task.area} />
              </dd>
            </div>
            <div>
              <dt>{t('taskPage.labelPriority')}</dt>
              <dd>
                <Badge tone={PRIORITY_TONE[task.priority]}>{t(PRIORITY_LABEL[task.priority])}</Badge>
              </dd>
            </div>
            <div>
              <dt>{t('taskPage.labelAssignee')}</dt>
              <dd>{task.assignee ? task.assignee.name : <span className={styles.muted}>{t('editor.unassigned')}</span>}</dd>
            </div>
          </dl>
          {task.returnedReason ? <p className={styles.returned}>{t('tasks.returned', { reason: task.returnedReason })}</p> : null}
          {task.status === 'done' && task.approvedBy ? <p className={styles.note}>{t('tasks.approvedBy', { name: task.approvedBy.name })}</p> : null}
          {moves.buttons(task)}

          <h3 className={styles.sub}>{t('taskPage.labelCriteria')}</h3>
          <p className={styles.text} dir="auto">{task.acceptanceCriteria ??<span className={styles.muted}>{t('taskPage.noCriteria')}</span>}</p>
          <h3 className={styles.sub}>{t('taskPage.labelDescription')}</h3>
          <p className={styles.text} dir="auto">{task.description ??<span className={styles.muted}>{t('taskPage.noDescription')}</span>}</p>
          <h3 className={styles.sub}>{t('taskPage.labelDeps')}</h3>
          {waiting.length === 0 ? (
            <p className={styles.muted}>{t('taskPage.noDeps')}</p>
          ) : (
            <ul className={styles.list}>
              {waiting.map((d) => (
                <li key={d.id}>
                  <Link to={`/panel/projeler/${projectId}/gorevler/${d.id}`}>{d.title}</Link> — {t(STATUS_LABEL[d.status])}
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <div className={styles.column}>
          <Timeline events={detail.events} locale={locale} />
          <CommentForm projectId={projectId} taskId={taskId} allowed={detail.can.comment} onDone={show} />
          <Files projectId={projectId} taskId={taskId} detail={detail} onDone={show} />
        </div>
      </div>
      {moves.dialogs}
    </>
  );
}

function Timeline({ events, locale }: { events: TaskEventView[]; locale: 'tr' | 'en' | 'ar' }) {
  const { t } = useT();
  return (
    <Panel title={t('taskPage.timelineTitle')} icon="clock" aside={formatNumber(locale, events.length)}>
      {events.length === 0 ? <p className={styles.muted}>{t('taskPage.timelineEmpty')}</p> : null}
      <ol className={styles.timeline}>
        {events.map((e) => (
          <li key={e.id} className={styles.event} data-kind={e.kind}>
            <time dateTime={e.createdAt} className={styles.when}>
              {formatDateTime(locale, e.createdAt)}
            </time>
            {e.kind === 'status' && e.from && e.to ? (
              <>
                <p>{t('taskPage.eventStatus', { name: e.actor.name, from: t(STATUS_LABEL[e.from]), to: t(STATUS_LABEL[e.to]) })}</p>
                {e.body ? <p className={styles.returned}>{t('taskPage.eventReason', { reason: e.body })}</p> : null}
              </>
            ) : null}
            {e.kind === 'comment' ? (
              <>
                <p className={styles.who}>{t('taskPage.eventComment', { name: e.actor.name })}</p>
                <p className={styles.comment} dir="auto">{e.body}</p>
              </>
            ) : null}
            {e.kind === 'attachment' ? <p>{t(e.fileAdded ? 'taskPage.eventAdded' : 'taskPage.eventRemoved', { name: e.actor.name, file: e.fileName ?? '' })}</p> : null}
          </li>
        ))}
      </ol>
    </Panel>
  );
}

function CommentForm({ projectId, taskId, allowed, onDone }: { projectId: string; taskId: string; allowed: boolean; onDone: (detail: TaskDetail) => void }) {
  const { t } = useT();
  const [text, setText] = useState('');
  const [error, setError] = useState<MessageKey | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  if (!allowed) return null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setProblem(null);
    setMessage('');
    const body = text.trim();
    if (body === '') return void setError('auth.errors.required');
    if (body.length > 2000) return void setError('company.errTooLong');
    setError(null);
    setPending(true);
    try {
      onDone(await addComment(projectId, taskId, body));
      setText('');
      setMessage(t('taskPage.commentPosted'));
    } catch (failure) {
      const own = fieldProblems(failure, ['body']);
      if (own.body) setError(own.body as MessageKey);
      else setProblem(describe(failure));
    } finally {
      setPending(false);
    }
  }

  return (
    <Panel title={t('taskPage.commentTitle')} icon="edit">
      <form noValidate onSubmit={submit} className={styles.form}>
        <div role="alert" className={styles.alert} data-visible={problem ? 'true' : undefined}>
          {problem ? t(problem.key, problem.params) : null}
        </div>
        <FormField label={t('taskPage.commentLabel')} required error={error ? t(error) : undefined}>
          <TextArea name="body" rows={3} value={text} disabled={pending} onChange={(e) => setText(e.target.value)} />
        </FormField>
        <div>
          <Button type="submit" loading={pending}>
            {pending ? t('taskPage.commentSending') : t('taskPage.commentSend')}
          </Button>
        </div>
        <p role="status" className={styles.message}>
          {message}
        </p>
      </form>
    </Panel>
  );
}

function Files({ projectId, taskId, detail, onDone }: { projectId: string; taskId: string; detail: TaskDetail; onDone: (detail: TaskDetail) => void }) {
  const { t, locale } = useT();
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [fileError, setFileError] = useState<MessageKey | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const size = (bytes: number) => (bytes < 1024 * 1024 ? t('taskPage.sizeKb', { n: formatNumber(locale, Math.max(1, Math.round(bytes / 1024))) }) : t('taskPage.sizeMb', { n: formatNumber(locale, Math.round((bytes / 1024 / 1024) * 10) / 10) }));

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ''; // the same file can be chosen again
    if (!file || busy) return;
    setProblem(null);
    setMessage('');
    setFileError(null);
    // the server checks everything again (and the CONTENT too); these only save a round trip
    if (file.size === 0) return void setFileError('taskPage.errEmpty');
    if (file.size > MAX_BYTES) return void setFileError('taskPage.errTooLarge');
    if (!EXTENSIONS.includes(file.name.split('.').pop()?.toLowerCase() ?? '')) return void setFileError('taskPage.errType');
    setBusy(true);
    try {
      onDone(await uploadAttachment(projectId, taskId, file));
      setMessage(t('taskPage.fileUploaded', { file: file.name }));
    } catch (failure) {
      const own = fieldProblems(failure, ['file']);
      if (own.file) setFileError(own.file as MessageKey);
      else setProblem(describe(failure));
    } finally {
      setBusy(false);
    }
  }

  async function remove(file: TaskAttachmentView) {
    setBusy(true);
    setProblem(null);
    setMessage('');
    try {
      onDone(await removeAttachment(projectId, taskId, file.id));
      setMessage(t('taskPage.fileRemoved', { file: file.fileName }));
    } catch (failure) {
      setProblem(describe(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title={t('taskPage.filesTitle')} icon="file" aside={formatNumber(locale, detail.attachments.length)}>
      <p role="status" className={styles.message}>
        {busy ? t('taskPage.filesUploading') : message}
      </p>
      <div role="alert" className={styles.alert} data-visible={problem ? 'true' : undefined}>
        {problem ? t(problem.key, problem.params) : null}
      </div>
      {detail.attachments.length === 0 ? <p className={styles.muted}>{t('taskPage.filesEmpty')}</p> : null}
      <ul className={styles.files}>
        {detail.attachments.map((file) => (
          <li key={file.id}>
            <span className={styles.fileName}>{file.fileName}</span>
            <span className={styles.note}>{t('taskPage.fileBy', { name: file.uploadedBy.name, size: size(file.sizeBytes) })}</span>
            <span className={styles.fileActions}>
              <a className={styles.download} href={attachmentUrl(projectId, taskId, file.id)} download aria-label={t('taskPage.downloadFor', { file: file.fileName })}>
                {t('taskPage.download')}
              </a>
              {file.canDelete ? (
                <Button variant="outline" disabled={busy} onClick={() => void remove(file)} aria-label={t('taskPage.removeFileFor', { file: file.fileName })}>
                  {t('taskPage.removeFile')}
                </Button>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      {detail.can.attach ? (
        <div className={styles.upload}>
          <label className={styles.uploadLabel}>
            {t('taskPage.filesChoose')}
            <input ref={input} type="file" name="file" disabled={busy} accept={EXTENSIONS.map((e) => `.${e}`).join(',')} onChange={(e) => void choose(e)} aria-describedby="files-hint" />
          </label>
          <p id="files-hint" className={styles.muted}>
            {t('taskPage.filesHint')}
          </p>
          {fileError ? (
            <p role="alert" className={styles.fieldError}>
              {t(fileError)}
            </p>
          ) : null}
        </div>
      ) : null}
    </Panel>
  );
}
