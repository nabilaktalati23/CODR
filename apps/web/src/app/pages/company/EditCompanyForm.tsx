import { useEffect, useRef, useState, type FormEvent } from 'react';
import { updateCompany, validateCompany, type Company, type CompanyPatch, type Language } from '../../../api';
import { Button } from '../../../components/Button';
import { FormField } from '../../../components/FormField';
import { Input } from '../../../components/Input';
import { Select } from '../../../components/Select';
import { useT, type MessageKey } from '../../../i18n';
import { Panel } from '../../ui/blocks';
import { describe, fieldMessage, fieldProblems, type Problem } from './problems';
import styles from './CompanyDetail.module.css';

const FIELDS = ['name', 'seatCap', 'subscriptionStart', 'subscriptionEnd', 'language'] as const;
type Field = (typeof FIELDS)[number];
type Errors = Partial<Record<Field, MessageKey>>;

/* Editing the company's own data. Only what CHANGED is sent. The same rules as the server run first; the server stays the judge
   (it also knows the number of current members, which the browser does not). */
export default function EditCompanyForm({ company, onSaved }: { company: Company; onSaved: (company: Company) => void }) {
  const { t } = useT();
  const nameRef = useRef<HTMLInputElement>(null);
  const seatCapRef = useRef<HTMLInputElement>(null);
  const startRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLInputElement>(null);
  const afterSave = useRef<Errors | null>(null); // a server-side problem to focus once the fields are enabled again
  const focusFirst = (bad: Errors) => {
    if (bad.name) nameRef.current?.focus();
    else if (bad.seatCap) seatCapRef.current?.focus();
    else if (bad.subscriptionStart) startRef.current?.focus();
    else if (bad.subscriptionEnd) endRef.current?.focus();
  };
  const [name, setName] = useState(company.name);
  const [seatCap, setSeatCap] = useState(String(company.seatCap));
  const [start, setStart] = useState(company.subscriptionStart);
  const [end, setEnd] = useState(company.subscriptionEnd);
  const [language, setLanguage] = useState<Language>(company.language);
  const [errors, setErrors] = useState<Errors>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [note, setNote] = useState<MessageKey | null>(null);
  const [pending, setPending] = useState(false);

  // a disabled field cannot take the focus, so focusing after a server answer waits until the form is enabled again
  useEffect(() => {
    if (!pending && afterSave.current) {
      focusFirst(afterSave.current);
      afterSave.current = null;
    }
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setProblem(null);
    setNote(null);

    const seats = seatCap.trim() === '' ? Number.NaN : Number(seatCap);
    const issues = validateCompany({ name, ownerName: 'x', ownerEmail: 'x@x.xx', seatCap: seats, subscriptionStart: start, subscriptionEnd: end, language }).filter((i) => (FIELDS as readonly string[]).includes(i.field));
    const found: Errors = {};
    for (const issue of issues) found[issue.field as Field] ??= fieldMessage(issue.code);
    setErrors(found);
    if (Object.keys(found).length > 0) return void focusFirst(found);

    const patch: CompanyPatch = {};
    if (name.trim() !== company.name) patch.name = name.trim();
    if (seats !== company.seatCap) patch.seatCap = seats;
    if (start !== company.subscriptionStart) patch.subscriptionStart = start;
    if (end !== company.subscriptionEnd) patch.subscriptionEnd = end;
    if (language !== company.language) patch.language = language;
    if (Object.keys(patch).length === 0) return void setNote('company.noChanges');

    setPending(true);
    try {
      onSaved(await updateCompany(company.id, patch));
      setNote('company.saved');
    } catch (error) {
      const own = fieldProblems(error, FIELDS);
      if (Object.keys(own).length > 0) {
        setErrors(own);
        afterSave.current = own;
      } else {
        setProblem(describe(error));
      }
    } finally {
      setPending(false);
    }
  }

  const err = (field: Field) => (errors[field] ? t(errors[field]) : undefined);

  return (
    <Panel title={t('company.editTitle')} icon="edit">
      <form noValidate onSubmit={submit} className={styles.form}>
        <div role="alert" className={styles.alert} data-visible={problem ? 'true' : undefined}>
          {problem ? t(problem.key, problem.params) : null}
        </div>
        <FormField label={t('company.name')} required error={err('name')}>
          <Input ref={nameRef} name="name" value={name} disabled={pending} onChange={(e) => setName(e.target.value)} />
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
        <p role="status" className={styles.note}>
          {note ? t(note) : ''}
        </p>
        <div>
          <Button type="submit" loading={pending}>
            {pending ? t('company.saving') : t('company.save')}
          </Button>
        </div>
      </form>
    </Panel>
  );
}
