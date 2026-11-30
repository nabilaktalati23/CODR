import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { createCompany, validateCompany, type Company, type InvitationResult, type Language, type NewCompanyInput } from '../../../api';
import { Button } from '../../../components/Button';
import { FormField } from '../../../components/FormField';
import { Input } from '../../../components/Input';
import { Select } from '../../../components/Select';
import { useT, type MessageKey } from '../../../i18n';
import { PATHS } from '../../paths';
import Icon from '../../ui/Icon';
import RouterButtonLink from '../../ui/RouterButtonLink';
import { PageHead, Panel } from '../../ui/blocks';
import { describe, fieldMessage, fieldProblems, type Problem } from './problems';
import styles from './CompanyDetail.module.css';

const LIST = `${PATHS.platformHome}/sirketler`;
const FIELDS = ['name', 'seatCap', 'subscriptionStart', 'subscriptionEnd', 'ownerName', 'ownerEmail', 'language'] as const;
type Field = (typeof FIELDS)[number];
type Errors = Partial<Record<Field, MessageKey>>;
/** The order in which a person meets the fields: the first bad one gets the focus. */
const FOCUS_ORDER = ['name', 'seatCap', 'subscriptionStart', 'subscriptionEnd', 'ownerName', 'ownerEmail'] as const;

/** A calendar day as «yyyy-mm-dd» in the viewer's own time zone (toISOString would shift it around midnight). */
const day = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
function defaults() {
  const start = new Date();
  const end = new Date(start);
  end.setFullYear(end.getFullYear() + 1);
  return { start: day(start), end: day(end) };
}

type Done = { company: Company; invitation: InvitationResult };

/* «Yeni şirket»: creates the company AND its first Owner/Admin in one step, and e-mails the owner a one-time activation link. The same
   rules as the server run first (the server stays the judge: it alone knows whether the e-mail is already taken). After success the
   page says what happened to the invitation — honestly, including when the e-mail could not be sent. */
export default function NewCompanyPage() {
  const { t } = useT();
  const initial = defaults();
  const nameRef = useRef<HTMLInputElement>(null);
  const seatCapRef = useRef<HTMLInputElement>(null);
  const startRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLInputElement>(null);
  const ownerNameRef = useRef<HTMLInputElement>(null);
  const ownerEmailRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef<HTMLDivElement>(null);
  const [name, setName] = useState('');
  const [seatCap, setSeatCap] = useState('5');
  const [start, setStart] = useState(initial.start);
  const [end, setEnd] = useState(initial.end);
  const [ownerName, setOwnerName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [language, setLanguage] = useState<Language>('tr');
  const [errors, setErrors] = useState<Errors>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const afterServer = useRef<Errors | null>(null); // a server-side problem to focus once the fields are enabled again

  useEffect(() => {
    document.title = `${t('newCompany.title')} — CODR`;
  }, [t]);

  const focusFirst = (bad: Errors) => {
    const order = { name: nameRef, seatCap: seatCapRef, subscriptionStart: startRef, subscriptionEnd: endRef, ownerName: ownerNameRef, ownerEmail: ownerEmailRef };
    const first = FOCUS_ORDER.find((f) => bad[f]);
    if (first) order[first].current?.focus();
  };

  // a disabled field cannot take the focus, so focusing after a server answer waits until the form is enabled again
  useEffect(() => {
    if (!pending && afterServer.current) {
      focusFirst(afterServer.current);
      afterServer.current = null;
    }
  });
  // after success the focus moves to the result, so a keyboard / screen-reader user lands on what happened
  useEffect(() => {
    if (done) doneRef.current?.focus();
  }, [done]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setProblem(null);

    const seats = seatCap.trim() === '' ? Number.NaN : Number(seatCap);
    const input: NewCompanyInput = { name: name.trim(), ownerName: ownerName.trim(), ownerEmail: ownerEmail.trim(), seatCap: seats, subscriptionStart: start, subscriptionEnd: end, language };
    const found: Errors = {};
    for (const issue of validateCompany(input)) found[issue.field as Field] ??= fieldMessage(issue.code);
    setErrors(found);
    if (Object.keys(found).length > 0) return void focusFirst(found);

    setPending(true);
    try {
      setDone(await createCompany(input));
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

  function startOver() {
    const fresh = defaults();
    setName('');
    setSeatCap('5');
    setStart(fresh.start);
    setEnd(fresh.end);
    setOwnerName('');
    setOwnerEmail('');
    setLanguage('tr');
    setErrors({});
    setProblem(null);
    setDone(null);
  }

  const err = (field: Field) => (errors[field] ? t(errors[field]) : undefined);
  const back = (
    <Link to={LIST} className={styles.back}>
      <Icon name="back" size={16} /> {t('company.back')}
    </Link>
  );

  if (done) {
    const { company, invitation } = done;
    return (
      <>
        {back}
        <PageHead title={t('newCompany.title')} />
        <div ref={doneRef} tabIndex={-1} className={styles.result}>
          <Panel title={t('newCompany.doneTitle')} icon="mail">
            <p role="status" className={styles.resultText}>
              {invitation.delivered ? t('newCompany.doneSent', { name: company.name, email: invitation.sentTo }) : t('newCompany.doneNotDelivered', { name: company.name })}
            </p>
            <div className={styles.actions}>
              <RouterButtonLink href={`${LIST}/${encodeURIComponent(company.id)}`}>{t('newCompany.openCompany')}</RouterButtonLink>
              <Button variant="outline" onClick={startOver}>
                {t('newCompany.another')}
              </Button>
            </div>
          </Panel>
        </div>
      </>
    );
  }

  return (
    <>
      {back}
      <PageHead title={t('newCompany.title')} lead={t('newCompany.lead')} />
      <form noValidate onSubmit={submit} className={styles.wizard}>
        <div role="alert" className={styles.alert} data-visible={problem ? 'true' : undefined}>
          {problem ? t(problem.key, problem.params) : null}
        </div>

        <div className={styles.twoCols}>
          <Panel title={t('newCompany.companySection')} icon="building">
            <div className={styles.form}>
              <FormField label={t('company.name')} required error={err('name')}>
                <Input ref={nameRef} name="name" autoComplete="off" value={name} disabled={pending} onChange={(e) => setName(e.target.value)} />
              </FormField>
              <FormField label={t('company.seatCap')} required hint={t('company.seatCapHint')} error={err('seatCap')}>
                <Input ref={seatCapRef} name="seatCap" type="number" inputMode="numeric" min={1} max={15} value={seatCap} disabled={pending} onChange={(e) => setSeatCap(e.target.value)} />
              </FormField>
              <div className={styles.pair}>
                <FormField label={t('company.start')} required error={err('subscriptionStart')}>
                  <Input ref={startRef} name="subscriptionStart" type="date" value={start} disabled={pending} onChange={(e) => setStart(e.target.value)} />
                </FormField>
                <FormField label={t('company.end')} required error={err('subscriptionEnd')}>
                  <Input ref={endRef} name="subscriptionEnd" type="date" value={end} disabled={pending} onChange={(e) => setEnd(e.target.value)} />
                </FormField>
              </div>
              <FormField label={t('company.language')}>
                <Select name="language" value={language} disabled={pending} onChange={(e) => setLanguage(e.target.value as Language)}>
                  <option value="tr">{t('lang.tr')}</option>
                  <option value="en">{t('lang.en')}</option>
                  <option value="ar">{t('lang.ar')}</option>
                </Select>
              </FormField>
            </div>
          </Panel>

          <Panel title={t('newCompany.ownerSection')} icon="users">
            <div className={styles.form}>
              <FormField label={t('newCompany.ownerName')} required error={err('ownerName')}>
                <Input ref={ownerNameRef} name="ownerName" autoComplete="off" value={ownerName} disabled={pending} onChange={(e) => setOwnerName(e.target.value)} />
              </FormField>
              <FormField label={t('newCompany.ownerEmail')} required hint={t('newCompany.ownerEmailHint')} error={err('ownerEmail')}>
                <Input
                  ref={ownerEmailRef}
                  name="ownerEmail"
                  type="email"
                  autoComplete="off"
                  inputMode="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={ownerEmail}
                  disabled={pending}
                  onChange={(e) => setOwnerEmail(e.target.value)}
                />
              </FormField>
            </div>
          </Panel>
        </div>

        <div className={styles.actions}>
          <Button type="submit" loading={pending}>
            {pending ? t('newCompany.creating') : t('newCompany.create')}
          </Button>
          <RouterButtonLink href={LIST} variant="outline">
            {t('newCompany.cancel')}
          </RouterButtonLink>
        </div>
      </form>
    </>
  );
}
