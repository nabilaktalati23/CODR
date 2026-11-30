import { useEffect, useRef, useState, type FormEvent } from 'react';
import { addCatalogueModule, addCustomModule, addTask, listModuleCatalogue, setDependencies, updateModule, updateTask, type CatalogueModule, type Plan, type PlanArea, type PlanModule, type PlanTask, type TaskPriority } from '../../../api';
import { Button } from '../../../components/Button';
import { Checkbox } from '../../../components/Checkbox';
import { Dialog } from '../../../components/Dialog';
import { FormField } from '../../../components/FormField';
import { Input } from '../../../components/Input';
import { Select } from '../../../components/Select';
import { useT, type MessageKey } from '../../../i18n';
import { describe, fieldProblems, type Problem } from '../company/problems';
import { TextArea } from './TextArea';
import styles from './PlanEditor.module.css';

/* The dialogs of the plan editor. Each one checks what it can before any call, shows the server's refusals under the right field, keeps what
   was typed on a failure, and sends ONLY what changed. They all answer with the whole plan after the change (the server's reply). */

const AREAS: PlanArea[] = ['fe', 'be', 'db', 'ts'];
const AREA_LABEL: Record<PlanArea, MessageKey> = { fe: 'area.fe', be: 'area.be', db: 'area.db', ts: 'area.ts' };
const PRIORITIES: TaskPriority[] = ['low', 'medium', 'high'];
const PRIORITY_LABEL: Record<TaskPriority, MessageKey> = { low: 'plan.priorityLow', medium: 'plan.priorityMedium', high: 'plan.priorityHigh' };
const MAX_DEPENDENCIES = 10;

type Done = (plan: Plan, message: MessageKey) => void;
type Errors<F extends string> = Partial<Record<F, MessageKey>>;

function Alert({ problem }: { problem: Problem | null }) {
  const { t } = useT();
  return (
    <div role="alert" className={styles.alert} data-visible={problem ? 'true' : undefined}>
      {problem ? t(problem.key, problem.params) : null}
    </div>
  );
}

function Footer({ formId, pending, submit, working, onClose, disabled }: { formId: string; pending: boolean; submit: string; working: string; onClose: () => void; disabled?: boolean }) {
  const { t } = useT();
  return (
    <>
      <Button variant="outline" onClick={onClose} disabled={pending}>
        {t('company.cancel')}
      </Button>
      <Button type="submit" form={formId} loading={pending} disabled={disabled}>
        {pending ? working : submit}
      </Button>
    </>
  );
}

// ------------------------------------------------------------------------------------------------------------------ add a module
type AddField = 'catalogueKey' | 'name' | 'description';
export function AddModuleDialog({ projectId, onClose, onDone }: { projectId: string; onClose: () => void; onDone: Done }) {
  const { t } = useT();
  const nameRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<'catalogue' | 'custom'>('catalogue');
  const [catalogue, setCatalogue] = useState<CatalogueModule[] | 'failed' | null>(null);
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [errors, setErrors] = useState<Errors<AddField>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let alive = true;
    listModuleCatalogue().then(
      (list) => alive && setCatalogue(list),
      () => alive && setCatalogue('failed'),
    );
    return () => {
      alive = false;
    };
  }, []);

  const groups = Array.isArray(catalogue) ? [...new Set(catalogue.map((m) => m.group))] : [];
  const picked = Array.isArray(catalogue) ? catalogue.find((m) => m.key === key) : undefined;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setProblem(null);
    const found: Errors<AddField> = {};
    if (mode === 'catalogue' && !picked) found.catalogueKey = 'auth.errors.required';
    if (mode === 'custom') {
      if (name.trim() === '') found.name = 'auth.errors.required';
      else if (name.trim().length > 120) found.name = 'company.errTooLong';
      if (description.trim().length > 1000) found.description = 'company.errTooLong';
    }
    setErrors(found);
    if (Object.keys(found).length > 0) return void (found.name ? nameRef.current?.focus() : undefined);
    setPending(true);
    try {
      const plan = mode === 'catalogue' ? await addCatalogueModule(projectId, key) : await addCustomModule(projectId, { name: name.trim(), description: description.trim() || null });
      onDone(plan, 'editor.moduleAdded');
    } catch (error) {
      const own = fieldProblems(error, ['catalogueKey', 'name', 'description']);
      if (Object.keys(own).length > 0) setErrors(own);
      else setProblem(describe(error));
    } finally {
      setPending(false);
    }
  }

  const err = (field: AddField) => (errors[field] ? t(errors[field]) : undefined);
  return (
    <Dialog open onClose={() => !pending && onClose()} title={t('editor.addModuleTitle')} footer={<Footer formId="add-module-form" pending={pending} submit={t('editor.add')} working={t('editor.adding')} onClose={onClose} />}>
      <form id="add-module-form" noValidate onSubmit={submit} className={styles.form}>
        <Alert problem={problem} />
        <fieldset className={styles.modes} disabled={pending}>
          <label>
            <input type="radio" name="mode" checked={mode === 'catalogue'} onChange={() => setMode('catalogue')} /> {t('editor.modeCatalogue')}
          </label>
          <label>
            <input type="radio" name="mode" checked={mode === 'custom'} onChange={() => setMode('custom')} /> {t('editor.modeCustom')}
          </label>
        </fieldset>
        {mode === 'catalogue' ? (
          <>
            <FormField label={t('editor.fieldCatalogue')} required error={err('catalogueKey')}>
              <Select name="catalogueKey" value={key} disabled={pending || !Array.isArray(catalogue)} onChange={(e) => setKey(e.target.value)}>
                <option value="">{t('editor.catalogueNone')}</option>
                {groups.map((group) => (
                  <optgroup key={group} label={group}>
                    {(Array.isArray(catalogue) ? catalogue : []).filter((m) => m.group === group).map((m) => (
                      <option key={m.key} value={m.key}>
                        {m.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </Select>
            </FormField>
            {catalogue === 'failed' ? <p className={styles.muted}>{t('overview.loadFailed')}</p> : null}
            {picked ? (
              <div className={styles.pickedModule}>
                <p className={styles.muted}>{picked.description}</p>
                <p className={styles.muted}>{t('editor.catalogueTasks', { count: picked.taskCount })}</p>
                <ul>
                  {picked.tasks.map((task) => (
                    <li key={task.title}>{task.title}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        ) : (
          <>
            <FormField label={t('editor.fieldModuleName')} required error={err('name')}>
              <Input ref={nameRef} name="name" autoComplete="off" value={name} disabled={pending} onChange={(e) => setName(e.target.value)} />
            </FormField>
            <FormField label={t('editor.fieldModuleDescription')} optional error={err('description')}>
              <TextArea name="description" rows={3} value={description} disabled={pending} onChange={(e) => setDescription(e.target.value)} />
            </FormField>
          </>
        )}
      </form>
    </Dialog>
  );
}

// ------------------------------------------------------------------------------------------------------------------ rename a module
export function ModuleDialog({ projectId, module, onClose, onDone }: { projectId: string; module: PlanModule; onClose: () => void; onDone: Done }) {
  const { t } = useT();
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(module.name);
  const [description, setDescription] = useState(module.description ?? '');
  const [errors, setErrors] = useState<Errors<'name' | 'description'>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setProblem(null);
    const found: typeof errors = {};
    if (name.trim() === '') found.name = 'auth.errors.required';
    else if (name.trim().length > 120) found.name = 'company.errTooLong';
    if (description.trim().length > 1000) found.description = 'company.errTooLong';
    setErrors(found);
    if (found.name) return void nameRef.current?.focus();
    if (found.description) return;
    const patch: { name?: string; description?: string | null } = {};
    if (name.trim() !== module.name) patch.name = name.trim();
    if ((description.trim() || null) !== module.description) patch.description = description.trim() || null;
    if (Object.keys(patch).length === 0) return onClose(); // nothing changed: no call
    setPending(true);
    try {
      onDone(await updateModule(projectId, module.id, patch), 'editor.moduleSaved');
    } catch (error) {
      const own = fieldProblems(error, ['name', 'description']);
      if (Object.keys(own).length > 0) setErrors(own);
      else setProblem(describe(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open onClose={() => !pending && onClose()} title={t('editor.editModuleTitle')} footer={<Footer formId="module-form" pending={pending} submit={t('projectPage.save')} working={t('projectPage.saving')} onClose={onClose} />}>
      <form id="module-form" noValidate onSubmit={submit} className={styles.form}>
        <Alert problem={problem} />
        <FormField label={t('editor.fieldModuleName')} required error={errors.name ? t(errors.name) : undefined}>
          <Input ref={nameRef} name="name" autoComplete="off" value={name} disabled={pending} onChange={(e) => setName(e.target.value)} />
        </FormField>
        <FormField label={t('editor.fieldModuleDescription')} optional error={errors.description ? t(errors.description) : undefined}>
          <TextArea name="description" rows={3} value={description} disabled={pending} onChange={(e) => setDescription(e.target.value)} />
        </FormField>
      </form>
    </Dialog>
  );
}

// ------------------------------------------------------------------------------------------------------------------ add / edit a task
type TaskField = 'title' | 'description' | 'priority' | 'area' | 'acceptanceCriteria' | 'dependsOn';
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

export function TaskDialog({ projectId, plan, module, task, onClose, onDone }: { projectId: string; plan: Plan; module: PlanModule; task: PlanTask | null; onClose: () => void; onDone: Done }) {
  const { t } = useT();
  const titleRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState(task?.title ?? '');
  const [description, setDescription] = useState(task?.description ?? '');
  const [priority, setPriority] = useState<TaskPriority>(task?.priority ?? 'medium');
  const [area, setArea] = useState<PlanArea>(task?.area ?? 'fe');
  const [criteria, setCriteria] = useState(task?.acceptanceCriteria ?? '');
  const [deps, setDeps] = useState<string[]>(task?.dependsOn ?? []);
  const [errors, setErrors] = useState<Errors<TaskField>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);
  const afterServer = useRef(false);

  useEffect(() => {
    if (!pending && afterServer.current) {
      afterServer.current = false;
      titleRef.current?.focus();
    }
  });

  const others = plan.modules.flatMap((m) => m.tasks.filter((x) => x.id !== task?.id).map((x) => ({ id: x.id, label: `${m.name}: ${x.title}` })));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setProblem(null);
    const found: Errors<TaskField> = {};
    if (title.trim() === '') found.title = 'auth.errors.required';
    else if (title.trim().length > 200) found.title = 'company.errTooLong';
    if (description.trim().length > 2000) found.description = 'company.errTooLong';
    if (criteria.trim().length > 2000) found.acceptanceCriteria = 'company.errTooLong';
    if (deps.length > MAX_DEPENDENCIES) found.dependsOn = 'editor.errTooManyDeps';
    setErrors(found);
    if (Object.keys(found).length > 0) return void (found.title ? titleRef.current?.focus() : undefined);

    const values = { title: title.trim(), description: description.trim() || null, priority, area, acceptanceCriteria: criteria.trim() || null };
    setPending(true);
    try {
      if (!task) {
        onDone(await addTask(projectId, module.id, values), 'editor.taskAdded');
        return;
      }
      const patch: Record<string, unknown> = {};
      if (values.title !== task.title) patch.title = values.title;
      if (values.description !== task.description) patch.description = values.description;
      if (values.priority !== task.priority) patch.priority = values.priority;
      if (values.area !== task.area) patch.area = values.area;
      if (values.acceptanceCriteria !== task.acceptanceCriteria) patch.acceptanceCriteria = values.acceptanceCriteria;
      const depsChanged = !sameSet(deps, task.dependsOn);
      if (Object.keys(patch).length === 0 && !depsChanged) return onClose(); // nothing changed: no call
      let latest: Plan | null = null;
      if (Object.keys(patch).length > 0) latest = await updateTask(projectId, task.id, patch);
      if (depsChanged) latest = await setDependencies(projectId, task.id, deps);
      if (latest) onDone(latest, 'editor.taskSaved');
    } catch (error) {
      const own = fieldProblems(error, ['title', 'description', 'priority', 'area', 'acceptanceCriteria', 'dependsOn']);
      if (Object.keys(own).length > 0) {
        setErrors(own);
        afterServer.current = true;
      } else {
        setProblem(describe(error));
      }
    } finally {
      setPending(false);
    }
  }

  const err = (field: TaskField) => (errors[field] ? t(errors[field]) : undefined);
  return (
    <Dialog open onClose={() => !pending && onClose()} title={task ? t('editor.editTaskTitle') : t('editor.newTaskTitle')} description={module.name} footer={<Footer formId="task-form" pending={pending} submit={task ? t('projectPage.save') : t('editor.add')} working={task ? t('projectPage.saving') : t('editor.adding')} onClose={onClose} />}>
      <form id="task-form" noValidate onSubmit={submit} className={styles.form}>
        <Alert problem={problem} />
        <FormField label={t('editor.fieldTitle')} required error={err('title')}>
          <Input ref={titleRef} name="title" autoComplete="off" value={title} disabled={pending} onChange={(e) => setTitle(e.target.value)} />
        </FormField>
        <div className={styles.twoCols}>
          <FormField label={t('editor.fieldArea')} required error={err('area')}>
            <Select name="area" value={area} disabled={pending} onChange={(e) => setArea(e.target.value as PlanArea)}>
              {AREAS.map((a) => (
                <option key={a} value={a}>
                  {t(AREA_LABEL[a])}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label={t('editor.fieldPriority')} required error={err('priority')}>
            <Select name="priority" value={priority} disabled={pending} onChange={(e) => setPriority(e.target.value as TaskPriority)}>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {t(PRIORITY_LABEL[p])}
                </option>
              ))}
            </Select>
          </FormField>
        </div>
        <FormField label={t('editor.fieldDescription')} optional error={err('description')}>
          <TextArea name="description" rows={3} value={description} disabled={pending} onChange={(e) => setDescription(e.target.value)} />
        </FormField>
        <FormField label={t('editor.fieldCriteria')} optional error={err('acceptanceCriteria')}>
          <TextArea name="acceptanceCriteria" rows={3} value={criteria} disabled={pending} onChange={(e) => setCriteria(e.target.value)} />
        </FormField>
        {task ? (
          <fieldset className={styles.deps} disabled={pending} aria-describedby="deps-hint">
            <legend>{t('editor.fieldDeps')}</legend>
            <p id="deps-hint" className={styles.muted}>
              {t('editor.depsHint')}
            </p>
            {others.length === 0 ? <p className={styles.muted}>{t('editor.depsNone')}</p> : null}
            {others.map((o) => (
              <Checkbox key={o.id} label={o.label} checked={deps.includes(o.id)} onChange={(e) => setDeps(e.target.checked ? [...deps, o.id] : deps.filter((d) => d !== o.id))} />
            ))}
            {err('dependsOn') ? <p className={styles.fieldError}>{err('dependsOn')}</p> : null}
          </fieldset>
        ) : null}
      </form>
    </Dialog>
  );
}
