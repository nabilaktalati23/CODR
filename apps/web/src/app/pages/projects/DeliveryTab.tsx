import { useCallback, useId, useState, type FormEvent } from 'react';
import { addChecklistItem, getDelivery, removeChecklistItem, tickChecklistItem, type ChecklistItem, type ChecklistKind, type DeliveryView, type ReadinessReason } from '../../../api';
import { Badge } from '../../../components/Badge';
import { Button } from '../../../components/Button';
import { Checkbox } from '../../../components/Checkbox';
import { FormField } from '../../../components/FormField';
import { Input } from '../../../components/Input';
import { Select } from '../../../components/Select';
import { useT, type MessageKey } from '../../../i18n';
import { formatDateTime, formatNumber } from '../../../i18n/format';
import { useRemote } from '../../useRemote';
import { Panel } from '../../ui/blocks';
import { describe, type Problem } from '../company/problems';
import { useHub } from './hub';
import styles from './Delivery.module.css';
import taskStyles from './Tasks.module.css';

const KINDS: ChecklistKind[] = ['test', 'document', 'file', 'other'];
const KIND_LABEL: Record<ChecklistKind, MessageKey> = { test: 'delivery.kindTest', document: 'delivery.kindDocument', file: 'delivery.kindFile', other: 'delivery.kindOther' };

/* «Teslimat»: the delivery checklist of the project and the answer to «is it ready to deliver?» — docs/decisions.md D-40. The SERVER decides
   (readiness is computed from the tasks and the ticked items, never stored) and who may change an item; this page shows every reason it gives,
   in the open, and only offers the controls the server allows. A ticked box is the manager's own statement, and the page says so. */
export function DeliveryTab() {
  const { t } = useT();
  const { project } = useHub();
  // a stable loader: a new function on every render would make the page fetch again on every render
  const { state } = useRemote(useCallback(() => getDelivery(project.id), [project.id]));
  const [local, setLocal] = useState<{ base: DeliveryView; view: DeliveryView } | null>(null);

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
  const view = local && local.base === state.data ? local.view : state.data;
  return <DeliveryCenter view={view} onChange={(next) => setLocal({ base: state.data, view: next })} />;
}

/** One sentence for each reason the server gives for «not ready» (shared with the release draft). */
export function readinessReasonText(t: ReturnType<typeof useT>['t'], locale: ReturnType<typeof useT>['locale'], reason: ReadinessReason): string {
  switch (reason.code) {
    case 'no_tasks':
      return t('delivery.reasonNoTasks');
    case 'tasks_open':
      return t('delivery.reasonTasksOpen', { module: reason.moduleName, open: formatNumber(locale, reason.open), total: formatNumber(locale, reason.total) });
    case 'no_checklist':
      return t('delivery.reasonNoChecklist');
    case 'item_missing':
      return t('delivery.reasonMissing', { title: reason.title, kind: t(KIND_LABEL[reason.kind]) });
  }
}

function DeliveryCenter({ view, onChange }: { view: DeliveryView; onChange: (view: DeliveryView) => void }) {
  const { t, locale } = useT();
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const { readiness } = view;

  async function run(work: () => Promise<DeliveryView>, done: string): Promise<boolean> {
    setBusy(true);
    setProblem(null);
    setMessage('');
    try {
      onChange(await work());
      setMessage(done);
      return true;
    } catch (error) {
      setProblem(describe(error));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const reasonText = (reason: ReadinessReason) => readinessReasonText(t, locale, reason);

  return (
    <>
      <Panel title={t('delivery.title')} icon="pie">
        <p className={taskStyles.muted}>{t('delivery.lead')}</p>
        <div className={styles.verdict} data-ready={readiness.ready ? 'true' : 'false'}>
          <Badge tone={readiness.ready ? 'ok' : 'warn'}>{readiness.ready ? t('delivery.ready') : t('delivery.notReady')}</Badge>
          <span>{readiness.ready ? t('delivery.readyNote') : t('delivery.notReadyNote')}</span>
        </div>
        <ul className={styles.summary}>
          <li>{t('delivery.tasksSummary', { done: formatNumber(locale, readiness.tasks.done), total: formatNumber(locale, readiness.tasks.total) })}</li>
          <li>{t('delivery.reqSummary', { done: formatNumber(locale, readiness.requirements.requiredDone), total: formatNumber(locale, readiness.requirements.required) })}</li>
        </ul>
        {readiness.reasons.length > 0 ? (
          <>
            <h3 className={styles.heading}>{t('delivery.reasonsTitle')}</h3>
            <ul className={styles.reasons}>
              {readiness.reasons.map((reason) => (
                <li key={reason.code === 'tasks_open' ? `t-${reason.moduleId}` : reason.code === 'item_missing' ? `i-${reason.itemId}` : reason.code}>{reasonText(reason)}</li>
              ))}
            </ul>
          </>
        ) : null}
      </Panel>

      <Panel title={t('delivery.checklistTitle')} icon="file" aside={formatNumber(locale, view.items.length)}>
        <p role="status" className={taskStyles.message}>
          {message}
        </p>
        <div role="alert" className={taskStyles.alert} data-visible={problem ? 'true' : undefined}>
          {problem ? t(problem.key, problem.params) : null}
        </div>
        {view.items.length === 0 ? (
          <p className={taskStyles.muted}>{t('delivery.empty')}</p>
        ) : (
          <ul className={styles.items}>
            {view.items.map((item) => (
              <Row
                key={item.id}
                item={item}
                canEdit={view.can.edit}
                busy={busy}
                onTick={(done) => void run(() => tickChecklistItem(view.project.id, item.id, done), t(done ? 'delivery.tickedMsg' : 'delivery.untickedMsg', { title: item.title }))}
                onRemove={() => void run(() => removeChecklistItem(view.project.id, item.id), t('delivery.removed'))}
              />
            ))}
          </ul>
        )}
        <p className={taskStyles.muted}>{t('delivery.noteManual')}</p>
        {view.can.edit ? (
          <AddForm view={view} busy={busy} onAdd={(input) => run(() => addChecklistItem(view.project.id, input), t('delivery.added'))} />
        ) : (
          <p className={taskStyles.closed}>{view.project.status === 'active' ? t('delivery.noteManagerOnly') : t('delivery.noteClosed')}</p>
        )}
      </Panel>
    </>
  );
}

function Row({ item, canEdit, busy, onTick, onRemove }: { item: ChecklistItem; canEdit: boolean; busy: boolean; onTick: (done: boolean) => void; onRemove: () => void }) {
  const { t, locale } = useT();
  return (
    <li className={styles.item}>
      <Checkbox label={item.title} checked={item.done} disabled={!canEdit || busy} onChange={(event) => onTick(event.target.checked)} />
      <div className={styles.meta}>
        <Badge tone="neutral">{t(KIND_LABEL[item.kind])}</Badge>
        <Badge tone={item.required ? 'orange' : 'neutral'}>{item.required ? t('delivery.required') : t('delivery.optional')}</Badge>
        <span>{item.module?.name ?? t('delivery.wholeProject')}</span>
        {item.done && item.doneBy && item.doneAt ? <span>{t('delivery.tickedBy', { name: item.doneBy.name, when: formatDateTime(locale, item.doneAt) })}</span> : null}
      </div>
      {canEdit ? (
        <Button variant="outline" disabled={busy} aria-label={t('delivery.removeItem', { title: item.title })} onClick={onRemove}>
          {t('delivery.remove')}
        </Button>
      ) : null}
    </li>
  );
}

function AddForm({ view, busy, onAdd }: { view: DeliveryView; busy: boolean; onAdd: (input: { kind: ChecklistKind; title: string; required: boolean; moduleId: string | null }) => Promise<boolean> }) {
  const { t } = useT();
  const headingId = useId();
  const [kind, setKind] = useState<ChecklistKind>('test');
  const [title, setTitle] = useState('');
  const [moduleId, setModuleId] = useState('');
  const [required, setRequired] = useState(true);
  const [error, setError] = useState<MessageKey | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (title.trim() === '') return setError('auth.errors.required');
    setError(null);
    if (await onAdd({ kind, title: title.trim(), required, moduleId: moduleId === '' ? null : moduleId })) {
      setTitle('');
      setModuleId('');
      setRequired(true);
    }
  }

  return (
    <form onSubmit={submit} className={styles.form} aria-labelledby={headingId} noValidate>
      <h3 id={headingId} className={styles.heading}>
        {t('delivery.addTitle')}
      </h3>
      <FormField label={t('delivery.fieldKind')}>
        <Select value={kind} onChange={(e) => setKind(e.target.value as ChecklistKind)}>
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {t(KIND_LABEL[k])}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField label={t('delivery.fieldTitle')} required error={error ? t(error) : undefined}>
        <Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
      </FormField>
      <FormField label={t('delivery.fieldModule')}>
        <Select value={moduleId} onChange={(e) => setModuleId(e.target.value)}>
          <option value="">{t('delivery.wholeProject')}</option>
          {view.modules.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </Select>
      </FormField>
      <Checkbox label={t('delivery.fieldRequired')} checked={required} onChange={(e) => setRequired(e.target.checked)} />
      <Button type="submit" disabled={busy}>
        {t('delivery.add')}
      </Button>
    </form>
  );
}
