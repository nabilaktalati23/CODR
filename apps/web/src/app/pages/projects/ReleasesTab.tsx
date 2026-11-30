import { useCallback, useId, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { createReleaseDraft, listReleases, type ReleaseList } from '../../../api';
import { Badge } from '../../../components/Badge';
import { Button } from '../../../components/Button';
import { FormField } from '../../../components/FormField';
import { Input } from '../../../components/Input';
import { useT, type MessageKey } from '../../../i18n';
import { formatDateTime } from '../../../i18n/format';
import { useRemote } from '../../useRemote';
import { Panel } from '../../ui/blocks';
import RouterButtonLink from '../../ui/RouterButtonLink';
import { describe, fieldProblems, type Problem } from '../company/problems';
import { useHub } from './hub';
import { TextArea } from './TextArea';
import styles from './Releases.module.css';
import taskStyles from './Tasks.module.css';

/* «Sürümler»: every release of the project — the draft first, then the published ones, newest number first (docs/decisions.md D-42).
   The SERVER says who may prepare a draft; this page only offers what it allows. */
export function ReleasesTab() {
  const { t } = useT();
  const { project } = useHub();
  const { state } = useRemote(useCallback(() => listReleases(project.id), [project.id]));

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
        {t('overview.loadFailed')}
      </div>
    );
  }
  return <ReleaseListView list={state.data} />;
}

function ReleaseListView({ list }: { list: ReleaseList }) {
  const { t, locale } = useT();
  const navigate = useNavigate();
  const base = `/panel/projeler/${list.project.id}/surumler`;
  const hasDraft = list.releases.some((r) => r.state === 'draft');

  return (
    <>
      <Panel title={t('release.title')} icon="file" aside={String(list.releases.length)}>
        <p className={taskStyles.muted}>{t('release.lead')}</p>
        {list.releases.length === 0 ? (
          <p className={taskStyles.muted}>{t('release.empty')}</p>
        ) : (
          <ul className={styles.list}>
            {list.releases.map((release) => (
              <li key={release.id} className={styles.row}>
                <div className={styles.rowHead}>
                  <Badge tone={release.state === 'published' ? 'ok' : 'warn'}>{release.state === 'published' ? t('release.publishedBadge') : t('release.draftBadge')}</Badge>
                  {release.label ? <span className={styles.label}>{release.label}</span> : null}
                  <span className={styles.name}>{release.title}</span>
                </div>
                <span className={styles.meta}>
                  {release.publishedBy && release.publishedAt
                    ? t('release.publishedBy', { name: release.publishedBy.name, when: formatDateTime(locale, release.publishedAt) })
                    : `${release.createdBy.name} · ${formatDateTime(locale, release.createdAt)}`}
                </span>
                <div>
                  <RouterButtonLink href={`${base}/${release.id}`} variant="outline" aria-label={`${t('release.open')}: ${release.label ?? t('release.draftBadge')} ${release.title}`}>
                    {t('release.open')}
                  </RouterButtonLink>
                </div>
              </li>
            ))}
          </ul>
        )}
        {list.can.create ? (
          <NewDraft projectId={list.project.id} onCreated={(id) => navigate(`${base}/${id}`)} />
        ) : (
          <p className={taskStyles.closed}>{list.project.status !== 'active' ? t('release.noteClosed') : hasDraft ? t('release.noteDraftExists') : t('release.noteManagerOnly')}</p>
        )}
      </Panel>
    </>
  );
}

function NewDraft({ projectId, onCreated }: { projectId: string; onCreated: (releaseId: string) => void }) {
  const { t } = useT();
  const headingId = useId();
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (title.trim() === '') return setError('auth.errors.required');
    setError(null);
    setProblem(null);
    setBusy(true);
    try {
      const created = await createReleaseDraft(projectId, { title: title.trim(), notes: notes.trim() === '' ? null : notes.trim() });
      onCreated(created.release.id);
    } catch (failure) {
      const field = fieldProblems(failure, ['title', 'notes']);
      if (field.title ?? field.notes) setError((field.title ?? field.notes)!);
      else setProblem(describe(failure));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className={styles.form} aria-labelledby={headingId} noValidate>
      <h3 id={headingId} className={styles.heading}>
        {t('release.newTitle')}
      </h3>
      <div role="alert" className={taskStyles.alert} data-visible={problem ? 'true' : undefined}>
        {problem ? t(problem.key, problem.params) : null}
      </div>
      <FormField label={t('release.fieldTitle')} required error={error ? t(error) : undefined}>
        <Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
      </FormField>
      <FormField label={t('release.fieldNotes')}>
        <TextArea value={notes} maxLength={4000} rows={3} onChange={(e) => setNotes(e.target.value)} />
      </FormField>
      <Button type="submit" disabled={busy}>
        {t('release.create')}
      </Button>
    </form>
  );
}
