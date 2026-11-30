import { useCallback, useId, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router';
import { discardReleaseDraft, getRelease, publishRelease, updateReleaseDraft, type ReleaseDetail } from '../../../api';
import { Badge } from '../../../components/Badge';
import { Button } from '../../../components/Button';
import { Checkbox } from '../../../components/Checkbox';
import { FormField } from '../../../components/FormField';
import { Input } from '../../../components/Input';
import { useT, type MessageKey } from '../../../i18n';
import { useRemote } from '../../useRemote';
import { Panel } from '../../ui/blocks';
import RouterButtonLink from '../../ui/RouterButtonLink';
import { describe, fieldProblems, type Problem } from '../company/problems';
import { readinessReasonText } from './DeliveryTab';
import { PassportSheet, PrintButton, PrintCopy } from './PassportSheet';
import { SnapshotView } from './SnapshotView';
import { useHub } from './hub';
import { TextArea } from './TextArea';
import styles from './Releases.module.css';
import taskStyles from './Tasks.module.css';

/* One release. A DRAFT can be edited, shows the live publishing gate (the project must be ready right now, D-40) and lets the manager choose
   which files enter the release by NAME; a PUBLISHED one is the «passport»: exactly what was captured when it was published, never what the
   project looks like today (docs/decisions.md D-42). The server decides who may edit or publish. */
export function ReleasePage() {
  const { t } = useT();
  const { project } = useHub();
  const { releaseId = '' } = useParams();
  const { state } = useRemote(useCallback(() => getRelease(project.id, releaseId), [project.id, releaseId]));
  const [local, setLocal] = useState<{ base: ReleaseDetail; view: ReleaseDetail } | null>(null);

  if (state.status === 'loading') {
    return (
      <p role="status" className={`${taskStyles.muted} ${taskStyles.loading}`}>
        {t('common.loading')}
      </p>
    );
  }
  if (state.status === 'failed') {
    return (
      <div role="alert" className={taskStyles.failure}>
        {state.http === 404 ? t('release.notFound') : t('overview.loadFailed')}
      </div>
    );
  }
  const detail = local && local.base === state.data ? local.view : state.data;
  const change = (next: ReleaseDetail) => setLocal({ base: state.data, view: next });
  return (
    <>
      <p>
        <RouterButtonLink href={`/panel/projeler/${detail.project.id}/surumler`} variant="outline">
          {t('release.back')}
        </RouterButtonLink>
      </p>
      {detail.release.state === 'published' ? <Passport detail={detail} /> : <Draft detail={detail} onChange={change} />}
    </>
  );
}

function Passport({ detail }: { detail: ReleaseDetail }) {
  return (
    <>
      <PrintButton />
      <PassportSheet detail={detail} />
      <PrintCopy>
        <PassportSheet detail={detail} />
      </PrintCopy>
    </>
  );
}

function Draft({ detail, onChange }: { detail: ReleaseDetail; onChange: (detail: ReleaseDetail) => void }) {
  const { t, locale } = useT();
  const navigate = useNavigate();
  const headingId = useId();
  const { release, draft, can, project } = detail;
  const [title, setTitle] = useState(release.title);
  const [notes, setNotes] = useState(release.notes ?? '');
  const [chosen, setChosen] = useState<string[]>([]);
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [titleError, setTitleError] = useState<MessageKey | null>(null);
  const ready = draft?.readiness.ready === true;

  async function run<T>(work: () => Promise<T>, done: (result: T) => void): Promise<void> {
    setBusy(true);
    setProblem(null);
    setMessage('');
    try {
      done(await work());
    } catch (failure) {
      setProblem(describe(failure));
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (title.trim() === '') return setTitleError('auth.errors.required');
    setTitleError(null);
    setBusy(true);
    setProblem(null);
    setMessage('');
    try {
      onChange(await updateReleaseDraft(project.id, release.id, { title: title.trim(), notes: notes.trim() === '' ? null : notes.trim() }));
      setMessage(t('release.saved'));
    } catch (failure) {
      const field = fieldProblems(failure, ['title', 'notes']);
      if (field.title ?? field.notes) setTitleError((field.title ?? field.notes)!);
      else setProblem(describe(failure));
    } finally {
      setBusy(false);
    }
  }

  const toggleFile = (id: string, on: boolean) => setChosen((now) => (on ? [...now, id] : now.filter((x) => x !== id)));

  return (
    <>
      <Panel title={t('release.draftHeading')} icon="file" aside={<Badge tone="warn">{t('release.draftBadge')}</Badge>}>
        <p role="status" className={taskStyles.message}>
          {message}
        </p>
        <div role="alert" className={taskStyles.alert} data-visible={problem ? 'true' : undefined}>
          {problem ? t(problem.key, problem.params) : null}
        </div>
        {can.edit ? (
          <form onSubmit={save} className={styles.form} aria-labelledby={headingId} noValidate>
            <h3 id={headingId} className={styles.heading}>
              {t('release.editTitle')}
            </h3>
            <FormField label={t('release.fieldTitle')} required error={titleError ? t(titleError) : undefined}>
              <Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
            </FormField>
            <FormField label={t('release.fieldNotes')}>
              <TextArea value={notes} maxLength={4000} rows={3} onChange={(e) => setNotes(e.target.value)} />
            </FormField>
            <div className={styles.actions}>
              <Button type="submit" disabled={busy}>
                {t('release.save')}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void run(() => discardReleaseDraft(project.id, release.id), () => navigate(`/panel/projeler/${project.id}/surumler`))}
              >
                {t('release.discard')}
              </Button>
            </div>
          </form>
        ) : (
          <>
            <strong>{release.title}</strong>
            {release.notes ? <p className={styles.notes} dir="auto">{release.notes}</p> : null}
          </>
        )}
      </Panel>

      {draft ? (
        <Panel title={t('release.gateTitle')} icon="pie">
          <div className={styles.gate}>
            <Badge tone={ready ? 'ok' : 'warn'}>{ready ? t('delivery.ready') : t('delivery.notReady')}</Badge>
            <span>{ready ? t('release.gateReady') : t('release.gateNotReady')}</span>
            {ready ? null : <span>{t('release.gateAction')}</span>}
            {ready ? null : (
              <div>
                <RouterButtonLink href={`/panel/projeler/${project.id}/teslimat`} variant="outline">
                  {t('release.gateLink')}
                </RouterButtonLink>
              </div>
            )}
            {draft.readiness.reasons.length > 0 ? (
              <ul className={styles.plain}>
                {draft.readiness.reasons.map((reason) => (
                  <li key={reason.code === 'tasks_open' ? `t-${reason.moduleId}` : reason.code === 'item_missing' ? `i-${reason.itemId}` : reason.code}>{readinessReasonText(t, locale, reason)}</li>
                ))}
              </ul>
            ) : null}
          </div>

          <h3 className={styles.heading}>{t('release.filesPickTitle')}</h3>
          <p className={taskStyles.muted}>{t('release.filesPickNote')}</p>
          {draft.files.length === 0 ? (
            <p className={taskStyles.muted}>{t('release.noCandidates')}</p>
          ) : (
            <ul className={styles.plain}>
              {draft.files.map((file) => (
                <li key={file.id}>
                  <Checkbox label={`${file.name} — ${file.task}`} checked={chosen.includes(file.id)} disabled={!can.publish || busy} onChange={(e) => toggleFile(file.id, e.target.checked)} />
                </li>
              ))}
            </ul>
          )}

          {can.publish ? (
            <div className={styles.gate}>
              <Checkbox label={t('release.confirm')} checked={understood} disabled={busy || !ready} onChange={(e) => setUnderstood(e.target.checked)} />
              <div className={styles.actions}>
                <Button
                  type="button"
                  disabled={busy || !ready || !understood}
                  onClick={() =>
                    void run(
                      () => publishRelease(project.id, release.id, chosen),
                      (published) => {
                        onChange(published);
                        setMessage(t('release.publishedMsg', { label: published.release.label ?? '' }));
                      },
                    )
                  }
                >
                  {t('release.publish')}
                </Button>
              </div>
            </div>
          ) : (
            <p className={taskStyles.closed}>{t('release.onlyManager')}</p>
          )}
        </Panel>
      ) : null}

      <Panel title={t('release.snapshotTitle')} icon="file">
        <SnapshotView snapshot={detail.snapshot} />
      </Panel>
    </>
  );
}
