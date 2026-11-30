import { useCallback, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { confirmPasswordReset, describeLink, HttpError, requestPasswordReset } from '../../../api';
import { Button, ButtonLink } from '../../../components/Button';
import RouterButtonLink from '../../ui/RouterButtonLink';
import { FormField } from '../../../components/FormField';
import { Input } from '../../../components/Input';
import { useT, type MessageKey } from '../../../i18n';
import { PATHS } from '../../paths';
import { useLinkToken } from '../../useLinkToken';
import { useRemote } from '../../useRemote';
import AccountFrame from './AccountFrame';
import NewPasswordForm from './NewPasswordForm';
import { describe, type Problem } from './problems';
import styles from './account.module.css';
import frame from '../PlatformLoginPage.module.css';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const REQUEST = '/reset-password';

/* «/reset-password» has two faces. WITH a one-time token (from the e-mail): choose the new password. WITHOUT one: ask for the e-mail
   (the sign-in page links here). Either way nothing tells the person whether an address is registered. */
export default function ResetPasswordPage() {
  const { token, present } = useLinkToken();
  // a «#token=» that is present but unusable is still a link attempt: it must end in «not valid», not in the request form
  return present ? <Choose token={token} /> : <Request />;
}

function Choose({ token }: { token: string | null }) {
  const { t } = useT();
  const load = useCallback(() => (token ? describeLink(token) : Promise.reject(new HttpError(400, 'invalid_link', 'no usable token'))), [token]);
  const { state, reload } = useRemote(load);
  const [spent, setSpent] = useState(false);
  const [done, setDone] = useState<'platform_admin' | 'member' | null>(null);

  if (state.status === 'loading') {
    return (
      <AccountFrame title={t('account.resetTitle')}>
        <p role="status" className={styles.status}>
          {t('common.loading')}
        </p>
      </AccountFrame>
    );
  }
  if (state.status === 'failed' && state.http !== 400) {
    return (
      <AccountFrame title={t('account.resetTitle')}>
        <div role="alert" className={frame.alert} data-visible="true" style={{ marginTop: 'var(--space-4)' }}>
          <span>{t(state.message)}</span>
        </div>
        <div className={styles.actions}>
          <Button variant="outline" onClick={reload}>
            {t('overview.retry')}
          </Button>
        </div>
      </AccountFrame>
    );
  }
  if (state.status === 'failed' || spent || (state.status === 'ready' && state.data.purpose !== 'password_reset')) return <Invalid />;
  if (state.status !== 'ready' || !token) return null;

  if (done) {
    return (
      <AccountFrame title={t('account.doneResetTitle')}>
        <p role="status" className={styles.body}>
          {done === 'platform_admin' ? t('account.doneResetPlatform') : t('account.doneResetMember')}
        </p>
        <div className={styles.actions}>
          <RouterButtonLink href={PATHS.login}>{t('account.goSignIn')}</RouterButtonLink>
        </div>
      </AccountFrame>
    );
  }

  const info = state.data;
  return (
    <AccountFrame title={t('account.resetTitle')} lead={t('account.resetLead', { name: info.name })}>
      <p className={styles.who}>
        <span className={styles.whoLabel}>{t('auth.email')}</span>
        <span className={styles.whoValue}>{info.email}</span>
      </p>
      <NewPasswordForm
        submitLabel="account.resetSubmit"
        busyLabel="account.resetting"
        onInvalidLink={() => setSpent(true)}
        onSubmit={async (password) => {
          await confirmPasswordReset(token, password);
          setDone(info.kind);
        }}
      />
    </AccountFrame>
  );
}

function Invalid() {
  const { t } = useT();
  return (
    <AccountFrame title={t('account.invalidTitle')}>
      <p role="alert" className={styles.body}>
        {t('account.invalidReset')}
      </p>
      <div className={styles.actions}>
        <ButtonLink href={REQUEST} variant="outline">
          {t('account.requestAnother')}
        </ButtonLink>
      </div>
    </AccountFrame>
  );
}

function Request() {
  const { t } = useT();
  const emailRef = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState('');
  const [error, setError] = useState<MessageKey | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setProblem(null);
    const address = email.trim();
    const found: MessageKey | null = address === '' ? 'auth.errors.required' : !EMAIL.test(address) ? 'auth.errors.invalidEmail' : null;
    setError(found);
    if (found) return void emailRef.current?.focus();

    setPending(true);
    // The page does not know whether this is a company member or a platform administrator (and must not ask): both doors are knocked
    // on, and both answer «accepted» for any address. Only the one that knows the address sends a mail.
    const results = await Promise.allSettled([requestPasswordReset(address, 'member'), requestPasswordReset(address, 'platform')]);
    setPending(false);
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed.length === results.length) return void setProblem(describe(failed[0]!.reason));
    setSent(true);
  }

  if (sent) {
    return (
      <AccountFrame title={t('account.requestDoneTitle')}>
        <p role="status" className={styles.body}>
          {t('account.requestDone')}
        </p>
        <div className={styles.actions}>
          <Link to={PATHS.login} className={styles.link}>
            {t('account.backToSignIn')}
          </Link>
        </div>
      </AccountFrame>
    );
  }

  return (
    <AccountFrame title={t('account.requestTitle')} lead={t('account.requestLead')}>
      <form noValidate onSubmit={submit} className={frame.form}>
        <div role="alert" className={frame.alert} data-visible={problem ? 'true' : undefined}>
          {problem ? (
            <>
              <span aria-hidden="true" className={frame.alertIcon}>
                !
              </span>
              <span>{t(problem.key, problem.params)}</span>
            </>
          ) : null}
        </div>
        <FormField label={t('auth.email')} required error={error ? t(error) : undefined}>
          <Input ref={emailRef} type="email" name="email" autoComplete="username" inputMode="email" autoCapitalize="none" spellCheck={false} value={email} disabled={pending} onChange={(e) => setEmail(e.target.value)} />
        </FormField>
        <Button type="submit" size="lg" fullWidth loading={pending}>
          {pending ? t('account.sending') : t('account.requestSubmit')}
        </Button>
      </form>
      <div className={styles.actions}>
        <Link to={PATHS.login} className={styles.link}>
          {t('account.backToSignIn')}
        </Link>
      </div>
    </AccountFrame>
  );
}
