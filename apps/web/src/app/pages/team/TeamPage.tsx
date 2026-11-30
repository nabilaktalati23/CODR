import { useEffect, useRef, useState, type FormEvent } from 'react';
import { disableMember, enableMember, inviteMember, listMembers, resendMemberInvitation, type InviteMemberInput, type Member, type MemberList, type MemberState } from '../../../api';
import { Badge, type BadgeTone } from '../../../components/Badge';
import { Button } from '../../../components/Button';
import { Dialog } from '../../../components/Dialog';
import { FormField } from '../../../components/FormField';
import { Input } from '../../../components/Input';
import { Menu, type MenuItem } from '../../../components/Menu';
import { Progress } from '../../../components/Progress';
import { Select } from '../../../components/Select';
import { Table } from '../../../components/Table';
import { useT, type MessageKey } from '../../../i18n';
import { formatDateTime, formatNumber } from '../../../i18n/format';
import { useAuth } from '../../auth';
import { PATHS } from '../../paths';
import { PageHead, Panel, StateBlock, StatCard } from '../../ui/blocks';
import RouterButtonLink from '../../ui/RouterButtonLink';
import { useRemote } from '../../useRemote';
import { describe, fieldProblems, type Problem } from '../company/problems';
import styles from './TeamPage.module.css';

const ROLE_LABEL: Record<Member['role'], MessageKey> = { owner: 'member.roleOwner', pm: 'member.rolePm', developer: 'member.roleDeveloper' };
const STATE_LABEL: Record<MemberState, MessageKey> = { invited: 'team.stateInvited', active: 'team.stateActive', disabled: 'team.stateDisabled' };
const STATE_TONE: Record<MemberState, BadgeTone> = { invited: 'warn', active: 'ok', disabled: 'neutral' };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const FIELDS = ['name', 'email', 'role'] as const;
type Field = (typeof FIELDS)[number];
const nobody = () => Promise.resolve<MemberList>({ members: [], seats: { used: 0, cap: 0 } });

/* «Ekip»: the people of the company and the seats they use (the platform allows at most 15). The Owner/Admin and PMs read it (a developer's
   menu has no «Ekip», and this page says so instead of asking the server for people a developer is not meant to see); only the Owner/Admin
   sees the buttons to invite, resend and disable — and the server checks that again for every call. */
export default function TeamPage() {
  const { t, locale } = useT();
  const { state: auth } = useAuth();
  const role = auth.status === 'signed-in' && auth.session.kind === 'user' ? auth.session.user.role : null;
  const allowed = role === 'owner' || role === 'pm';
  const { state, reload } = useRemote(allowed ? listMembers : nobody);
  const [local, setLocal] = useState<{ base: MemberList; members: Member[] } | null>(null);
  const [message, setMessage] = useState<string>('');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [confirming, setConfirming] = useState<Member | null>(null);
  const isOwner = role === 'owner';

  useEffect(() => {
    document.title = `${t('team.title')} — CODR`;
  }, [t]);

  if (!allowed) {
    return (
      <StateBlock
        kind="forbidden"
        icon="lock"
        title={t('state.forbiddenTitle')}
        reason={t('team.noAccess')}
        code={t('state.forbiddenCode')}
        action={<RouterButtonLink href={PATHS.memberHome} variant="outline">{t('state.backHome')}</RouterButtonLink>}
      />
    );
  }
  if (state.status === 'loading') {
    return (
      <>
        <PageHead title={t('team.title')} lead={t('team.lead')} />
        <p role="status" className={styles.muted}>
          {t('common.loading')}
        </p>
      </>
    );
  }
  if (state.status === 'failed') {
    return (
      <>
        <PageHead title={t('team.title')} lead={t('team.lead')} />
        <div role="alert" className={styles.failure}>
          <p>
            {t('overview.loadFailed')} {t(state.message)}
          </p>
          <Button variant="outline" onClick={reload}>
            {t('overview.retry')}
          </Button>
        </div>
      </>
    );
  }

  const base = state.data;
  const members = local && local.base === base ? local.members : base.members;
  const cap = base.seats.cap;
  const used = members.filter((m) => m.state !== 'disabled').length; // a disabled person holds no seat
  const full = used >= cap;
  const setMembers = (next: Member[]) => setLocal({ base, members: next });
  const replace = (updated: Member) => setMembers(members.map((m) => (m.id === updated.id ? updated : m)));

  async function act(member: Member, run: () => Promise<string>) {
    setBusy(member.id);
    setProblem(null);
    setMessage('');
    try {
      setMessage(await run());
    } catch (error) {
      setProblem(describe(error));
    } finally {
      setBusy(null);
    }
  }

  const resend = (member: Member) =>
    act(member, async () => {
      const invitation = await resendMemberInvitation(member.id);
      return invitation.delivered ? t('team.resentOk', { email: invitation.sentTo }) : t('team.resentNotDelivered');
    });
  const enable = (member: Member) =>
    act(member, async () => {
      replace(await enableMember(member.id));
      return t('team.enabledOk', { name: member.name });
    });
  async function disable(member: Member) {
    await act(member, async () => {
      replace(await disableMember(member.id));
      return t('team.disabledOk', { name: member.name });
    });
    setConfirming(null);
  }

  const itemsFor = (member: Member): MenuItem[] => {
    if (member.role === 'owner') return [];
    const off = busy !== null;
    if (member.state === 'disabled') return [{ id: 'enable', label: t('team.enable'), onSelect: () => void enable(member), disabled: off }];
    const items: MenuItem[] = [];
    if (member.state === 'invited') items.push({ id: 'resend', label: t('team.resend'), onSelect: () => void resend(member), disabled: off });
    items.push({ id: 'disable', label: t('team.disable'), onSelect: () => setConfirming(member), danger: true, disabled: off });
    return items;
  };

  return (
    <>
      <PageHead
        title={t('team.title')}
        lead={t('team.lead')}
        actions={
          isOwner ? (
            <Button onClick={() => setInviting(true)} disabled={full}>
              {t('team.invite')}
            </Button>
          ) : undefined
        }
      />

      <div className={styles.top}>
        <StatCard label={t('team.seatsTitle')} value={formatNumber(locale, used)} unit={`/ ${formatNumber(locale, cap)}`}>
          <Progress value={used} max={cap} aria-label={t('team.seatsFill')} tone={full ? 'warn' : 'petrol'} />
          {full ? <Badge tone="warn">{t('team.seatsFull')}</Badge> : null}
        </StatCard>
        {full && isOwner ? <p className={styles.note}>{t('team.seatsFullNote')}</p> : null}
        {!isOwner ? <p className={styles.note}>{t('team.onlyOwner')}</p> : null}
      </div>

      <p role="status" className={styles.message}>
        {message}
      </p>
      <div role="alert" className={styles.alert} data-visible={problem ? 'true' : undefined}>
        {problem ? t(problem.key, problem.params) : null}
      </div>

      <Panel title={t('team.caption')} icon="users" aside={formatNumber(locale, members.length)}>
        {members.length === 1 && isOwner ? <p className={styles.muted}>{t('team.emptyHint')}</p> : null}
        <Table caption={t('team.caption')} hideCaption>
          <thead>
            <tr>
              <th scope="col">{t('team.colName')}</th>
              <th scope="col">{t('team.colEmail')}</th>
              <th scope="col">{t('team.colRole')}</th>
              <th scope="col">{t('team.colState')}</th>
              <th scope="col">{t('team.colLast')}</th>
              {isOwner ? (
                <th scope="col" className={styles.actionsHead}>
                  <span className={styles.srOnly}>{t('team.actions')}</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {members.map((member) => {
              const items = itemsFor(member);
              return (
                <tr key={member.id}>
                  <th scope="row">{member.name}</th>
                  <td className={styles.email}>{member.email}</td>
                  <td>
                    <Badge tone={member.role === 'owner' ? 'info' : 'neutral'}>{t(ROLE_LABEL[member.role])}</Badge>
                  </td>
                  <td>
                    <Badge tone={STATE_TONE[member.state]}>{t(STATE_LABEL[member.state])}</Badge>
                  </td>
                  <td className={styles.time}>{member.lastLoginAt ? <time dateTime={member.lastLoginAt}>{formatDateTime(locale, member.lastLoginAt)}</time> : <span className={styles.muted}>{t('team.neverSignedIn')}</span>}</td>
                  {isOwner ? (
                    <td className={styles.actionsCell}>
                      {items.length > 0 ? (
                        <Menu
                          align="end"
                          label={
                            <span>
                              <span aria-hidden="true">{t('team.actions')}</span>
                              <span className={styles.srOnly}>{t('team.actionsFor', { name: member.name })}</span>
                            </span>
                          }
                          items={items}
                        />
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </Table>
      </Panel>

      <InviteDialog
        open={inviting}
        onClose={() => setInviting(false)}
        onInvited={(member, delivered, email) => {
          setMembers([...members, member]);
          setMessage(delivered ? t('team.invitedOk', { name: member.name, email }) : t('team.invitedNotDelivered', { name: member.name }));
          setProblem(null);
          setInviting(false);
        }}
      />

      <Dialog
        open={confirming !== null}
        onClose={() => busy === null && setConfirming(null)}
        alert
        title={t('team.disableTitle')}
        description={confirming ? t('team.disableBody', { name: confirming.name }) : undefined}
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirming(null)} disabled={busy !== null} data-autofocus>
              {t('company.cancel')}
            </Button>
            <Button onClick={() => confirming && void disable(confirming)} loading={busy !== null}>
              {busy !== null ? t('company.working') : t('team.confirmDisable')}
            </Button>
          </>
        }
      />
    </>
  );
}

function InviteDialog({ open, onClose, onInvited }: { open: boolean; onClose: () => void; onInvited: (member: Member, delivered: boolean, email: string) => void }) {
  const { t } = useT();
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<InviteMemberInput['role']>('developer');
  const [errors, setErrors] = useState<Partial<Record<Field, MessageKey>>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);
  const afterServer = useRef<Partial<Record<Field, MessageKey>> | null>(null); // a server-side problem to focus once the fields are enabled again

  const focusFirst = (bad: Partial<Record<Field, MessageKey>>) => {
    if (bad.name) nameRef.current?.focus();
    else if (bad.email) emailRef.current?.focus();
  };
  useEffect(() => {
    if (!pending && afterServer.current) {
      focusFirst(afterServer.current);
      afterServer.current = null;
    }
  });

  const close = () => {
    if (pending) return;
    setName('');
    setEmail('');
    setRole('developer');
    setErrors({});
    setProblem(null);
    onClose();
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setProblem(null);
    const input: InviteMemberInput = { name: name.trim(), email: email.trim(), role };
    const found: typeof errors = {};
    if (input.name === '') found.name = 'auth.errors.required';
    else if (input.name.length > 120) found.name = 'company.errTooLong';
    if (input.email === '') found.email = 'auth.errors.required';
    else if (!EMAIL.test(input.email) || input.email.length > 254) found.email = 'auth.errors.invalidEmail';
    setErrors(found);
    if (Object.keys(found).length > 0) return void focusFirst(found);

    setPending(true);
    try {
      const { member, invitation } = await inviteMember(input);
      setName('');
      setEmail('');
      setRole('developer');
      setErrors({});
      onInvited(member, invitation.delivered, invitation.sentTo);
    } catch (error) {
      const own = fieldProblems(error, FIELDS);
      if (Object.keys(own).length > 0) {
        setErrors(own);
        afterServer.current = own;
      } else {
        setProblem(describe(error)); // also turns «seats / seat_cap_reached» into its sentence
      }
    } finally {
      setPending(false);
    }
  }

  const err = (field: Field) => (errors[field] ? t(errors[field]) : undefined);
  return (
    <Dialog
      open={open}
      onClose={close}
      title={t('team.inviteTitle')}
      description={t('team.inviteLead')}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={pending}>
            {t('company.cancel')}
          </Button>
          <Button type="submit" form="invite-member-form" loading={pending}>
            {pending ? t('team.sending') : t('team.send')}
          </Button>
        </>
      }
    >
      <form id="invite-member-form" noValidate onSubmit={submit} className={styles.form}>
        <div role="alert" className={styles.alert} data-visible={problem ? 'true' : undefined}>
          {problem ? t(problem.key, problem.params) : null}
        </div>
        <FormField label={t('team.fieldName')} required error={err('name')}>
          <Input ref={nameRef} name="name" autoComplete="off" value={name} disabled={pending} onChange={(e) => setName(e.target.value)} />
        </FormField>
        <FormField label={t('team.fieldEmail')} required error={err('email')}>
          <Input ref={emailRef} name="email" type="email" autoComplete="off" inputMode="email" autoCapitalize="none" spellCheck={false} value={email} disabled={pending} onChange={(e) => setEmail(e.target.value)} />
        </FormField>
        <FormField label={t('team.fieldRole')} required error={err('role')}>
          <Select name="role" value={role} disabled={pending} onChange={(e) => setRole(e.target.value as InviteMemberInput['role'])}>
            <option value="developer">{t('member.roleDeveloper')}</option>
            <option value="pm">{t('member.rolePm')}</option>
          </Select>
        </FormField>
      </form>
    </Dialog>
  );
}
