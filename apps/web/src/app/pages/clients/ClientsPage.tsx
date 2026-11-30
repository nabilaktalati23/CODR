import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createClient, listClients, updateClient, type ClientPatch, type ClientSummary } from '../../../api';
import { Button } from '../../../components/Button';
import { Dialog } from '../../../components/Dialog';
import { FormField } from '../../../components/FormField';
import { Input } from '../../../components/Input';
import { Table } from '../../../components/Table';
import { useT, type MessageKey } from '../../../i18n';
import { formatNumber } from '../../../i18n/format';
import { useAuth } from '../../auth';
import { PageHead, Panel, StateBlock } from '../../ui/blocks';
import RouterButtonLink from '../../ui/RouterButtonLink';
import { PATHS } from '../../paths';
import { useRemote } from '../../useRemote';
import { describe, fieldProblems, type Problem } from '../company/problems';
import { TextArea } from '../projects/TextArea';
import styles from './ClientsPage.module.css';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const FIELDS = ['name', 'contactName', 'contactEmail', 'note'] as const;
type Field = (typeof FIELDS)[number];
const none = () => Promise.resolve<ClientSummary[]>([]);

/* «Müşteriler»: the agency's customers — internal records, never accounts. For the Owner/Admin and PMs; the server refuses a developer
   (403), and this page says so instead of showing an empty list. */
export default function ClientsPage() {
  const { t, locale } = useT();
  const { state: auth } = useAuth();
  const role = auth.status === 'signed-in' && auth.session.kind === 'user' ? auth.session.user.role : null;
  const allowed = role === 'owner' || role === 'pm';
  const { state } = useRemote(allowed ? listClients : none);
  const [local, setLocal] = useState<{ base: ClientSummary[]; clients: ClientSummary[] } | null>(null);
  const [dialog, setDialog] = useState<{ client: ClientSummary | null } | null>(null);
  const [message, setMessage] = useState('');

  useEffect(() => {
    document.title = `${t('clients.title')} — CODR`;
  }, [t]);

  const head = <PageHead title={t('clients.title')} lead={t('clients.lead')} actions={allowed ? <Button onClick={() => setDialog({ client: null })}>{t('clients.new')}</Button> : undefined} />;
  if (!allowed) {
    return (
      <StateBlock
        kind="forbidden"
        icon="lock"
        title={t('state.forbiddenTitle')}
        reason={t('clients.noAccess')}
        code={t('state.forbiddenCode')}
        action={<RouterButtonLink href={PATHS.memberHome} variant="outline">{t('state.backHome')}</RouterButtonLink>}
      />
    );
  }
  if (state.status === 'loading') {
    return (
      <>
        {head}
        <p role="status" className={styles.muted}>
          {t('common.loading')}
        </p>
      </>
    );
  }
  if (state.status === 'failed') {
    return (
      <>
        {head}
        <div role="alert" className={styles.failure}>
          <p>
            {t('overview.loadFailed')} {t(state.message)}
          </p>
        </div>
      </>
    );
  }

  const base = state.data;
  const clients = local && local.base === base ? local.clients : base;
  const sorted = [...clients].sort((a, b) => a.name.localeCompare(b.name, locale));
  const setClients = (next: ClientSummary[]) => setLocal({ base, clients: next });

  return (
    <>
      {head}
      <p role="status" className={styles.message}>
        {message}
      </p>
      <Panel title={t('clients.caption')} icon="users" aside={formatNumber(locale, clients.length)}>
        {clients.length === 0 ? (
          <StateBlock kind="empty" icon="users" title={t('clients.emptyTitle')} reason={t('clients.empty')} />
        ) : (
          <Table caption={t('clients.caption')} hideCaption>
            <thead>
              <tr>
                <th scope="col">{t('clients.colName')}</th>
                <th scope="col">{t('clients.colContact')}</th>
                <th scope="col">{t('clients.colEmail')}</th>
                <th scope="col">{t('clients.colProjects')}</th>
                <th scope="col" className={styles.actionsHead}>
                  <span className={styles.srOnly}>{t('team.actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((client) => (
                <tr key={client.id}>
                  <th scope="row">{client.name}</th>
                  <td>{client.contactName ?? '—'}</td>
                  <td className={styles.email}>{client.contactEmail ?? '—'}</td>
                  <td className={styles.num}>{formatNumber(locale, client.projectCount)}</td>
                  <td className={styles.actionsCell}>
                    <Button variant="outline" onClick={() => setDialog({ client })} aria-label={t('clients.editFor', { name: client.name })}>
                      {t('clients.edit')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
      {dialog ? (
        <ClientDialog
          client={dialog.client}
          onClose={() => setDialog(null)}
          onSaved={(saved, created) => {
            setClients(created ? [...clients, saved] : clients.map((c) => (c.id === saved.id ? saved : c)));
            setMessage(t(created ? 'clients.createdOk' : 'clients.updatedOk', { name: saved.name }));
            setDialog(null);
          }}
        />
      ) : null}
    </>
  );
}

function ClientDialog({ client, onClose, onSaved }: { client: ClientSummary | null; onClose: () => void; onSaved: (client: ClientSummary, created: boolean) => void }) {
  const { t } = useT();
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(client?.name ?? '');
  const [contactName, setContactName] = useState(client?.contactName ?? '');
  const [contactEmail, setContactEmail] = useState(client?.contactEmail ?? '');
  const [note, setNote] = useState(client?.note ?? '');
  const [errors, setErrors] = useState<Partial<Record<Field, MessageKey>>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);
  const afterServer = useRef<Partial<Record<Field, MessageKey>> | null>(null);

  const focusFirst = (bad: Partial<Record<Field, MessageKey>>) => (bad.name ? nameRef.current : bad.contactEmail ? emailRef.current : null)?.focus();
  useEffect(() => {
    if (!pending && afterServer.current) {
      focusFirst(afterServer.current);
      afterServer.current = null;
    }
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setProblem(null);
    const next = { name: name.trim(), contactName: contactName.trim() || null, contactEmail: contactEmail.trim() || null, note: note.trim() || null };
    const found: typeof errors = {};
    if (next.name === '') found.name = 'auth.errors.required';
    else if (next.name.length > 120) found.name = 'company.errTooLong';
    if ((next.contactName?.length ?? 0) > 120) found.contactName = 'company.errTooLong';
    if (next.contactEmail && (!EMAIL.test(next.contactEmail) || next.contactEmail.length > 254)) found.contactEmail = 'auth.errors.invalidEmail';
    if ((next.note?.length ?? 0) > 1000) found.note = 'company.errTooLong';
    setErrors(found);
    if (Object.keys(found).length > 0) return void focusFirst(found);

    const patch: ClientPatch = {};
    if (client) {
      if (next.name !== client.name) patch.name = next.name;
      if (next.contactName !== client.contactName) patch.contactName = next.contactName;
      if (next.contactEmail !== client.contactEmail) patch.contactEmail = next.contactEmail;
      if (next.note !== client.note) patch.note = next.note;
      if (Object.keys(patch).length === 0) return onClose(); // nothing changed: no call
    }

    setPending(true);
    try {
      const saved = client ? await updateClient(client.id, patch) : await createClient(next);
      onSaved(saved, client === null);
    } catch (error) {
      const own = fieldProblems(error, FIELDS);
      if (Object.keys(own).length > 0) {
        setErrors(own);
        afterServer.current = own;
      } else {
        setProblem(describe(error));
      }
    } finally {
      setPending(false);
    }
  }

  const err = (field: Field) => (errors[field] ? t(errors[field]) : undefined);
  return (
    <Dialog
      open
      onClose={() => !pending && onClose()}
      title={client ? t('clients.editTitle') : t('clients.newTitle')}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            {t('company.cancel')}
          </Button>
          <Button type="submit" form="client-form" loading={pending}>
            {pending ? t('projectPage.saving') : t('projectPage.save')}
          </Button>
        </>
      }
    >
      <form id="client-form" noValidate onSubmit={submit} className={styles.form}>
        <div role="alert" className={styles.alert} data-visible={problem ? 'true' : undefined}>
          {problem ? t(problem.key, problem.params) : null}
        </div>
        <FormField label={t('clients.fieldName')} required error={err('name')}>
          <Input ref={nameRef} name="name" autoComplete="off" value={name} disabled={pending} onChange={(e) => setName(e.target.value)} />
        </FormField>
        <FormField label={t('clients.fieldContact')} optional error={err('contactName')}>
          <Input name="contactName" autoComplete="off" value={contactName} disabled={pending} onChange={(e) => setContactName(e.target.value)} />
        </FormField>
        <FormField label={t('clients.fieldEmail')} optional error={err('contactEmail')}>
          <Input ref={emailRef} name="contactEmail" type="email" autoComplete="off" inputMode="email" autoCapitalize="none" spellCheck={false} value={contactEmail} disabled={pending} onChange={(e) => setContactEmail(e.target.value)} />
        </FormField>
        <FormField label={t('clients.fieldNote')} optional error={err('note')}>
          <TextArea name="note" rows={3} value={note} disabled={pending} onChange={(e) => setNote(e.target.value)} />
        </FormField>
      </form>
    </Dialog>
  );
}
