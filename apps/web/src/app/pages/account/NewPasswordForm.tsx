import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '../../../components/Button';
import { FormField } from '../../../components/FormField';
import { PasswordInput } from '../../../components/PasswordInput';
import { useT, type MessageKey } from '../../../i18n';
import { describe, isInvalidLink, passwordProblem, type Problem } from './problems';
import styles from '../PlatformLoginPage.module.css';

const MIN = 10;
const MAX = 128;

/* Choosing a password — shared by «activate» and «reset». Checks the length and the repeat BEFORE sending; the server alone knows the
   other rules (too common, contains your name…) and answers with a code that lands on the field. A link that was spent or expired
   meanwhile is handed back to the page (`onInvalidLink`), which then shows the «not valid» screen. The password is never shown
   except when the person asks (the eye button) and is never kept after a successful step. */
export default function NewPasswordForm({ submitLabel, busyLabel, onSubmit, onInvalidLink }: { submitLabel: MessageKey; busyLabel: MessageKey; onSubmit: (password: string) => Promise<void>; onInvalidLink: () => void }) {
  const { t } = useT();
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ password?: MessageKey; confirm?: MessageKey }>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);
  const refocus = useRef<'password' | 'confirm' | null>(null); // focus requested while the fields were still disabled

  useEffect(() => {
    if (!pending && refocus.current) {
      (refocus.current === 'password' ? passwordRef : confirmRef).current?.focus();
      refocus.current = null;
    }
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setProblem(null);
    const length = [...password.normalize('NFKC')].length; // code points, like the server
    const found: typeof errors = {};
    if (password === '') found.password = 'auth.errors.required';
    else if (length < MIN) found.password = 'account.errTooShort';
    else if (length > MAX) found.password = 'account.errTooLong';
    if (confirm !== password) found.confirm = confirm === '' ? 'auth.errors.required' : 'account.mismatch';
    setErrors(found);
    if (found.password) return void passwordRef.current?.focus();
    if (found.confirm) return void confirmRef.current?.focus();

    setPending(true);
    try {
      await onSubmit(password);
      setPassword('');
      setConfirm('');
    } catch (error) {
      if (isInvalidLink(error)) return onInvalidLink();
      const rule = passwordProblem(error);
      if (rule) {
        setErrors({ password: rule });
        refocus.current = 'password';
      } else {
        setProblem(describe(error));
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <form noValidate onSubmit={submit} className={styles.form}>
      <div role="alert" className={styles.alert} data-visible={problem ? 'true' : undefined}>
        {problem ? (
          <>
            <span aria-hidden="true" className={styles.alertIcon}>
              !
            </span>
            <span>{t(problem.key, problem.params)}</span>
          </>
        ) : null}
      </div>
      <FormField label={t('account.newPassword')} required hint={t('account.passwordHint')} error={errors.password ? t(errors.password) : undefined}>
        <PasswordInput ref={passwordRef} name="password" autoComplete="new-password" value={password} disabled={pending} onChange={(e) => setPassword(e.target.value)} />
      </FormField>
      <FormField label={t('account.confirmPassword')} required error={errors.confirm ? t(errors.confirm) : undefined}>
        <PasswordInput ref={confirmRef} name="confirm" autoComplete="new-password" value={confirm} disabled={pending} onChange={(e) => setConfirm(e.target.value)} />
      </FormField>
      <Button type="submit" size="lg" fullWidth loading={pending}>
        {pending ? t(busyLabel) : t(submitLabel)}
      </Button>
    </form>
  );
}
