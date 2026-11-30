import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { HttpError } from '../../api';
import { Button } from '../../components/Button';
import { FormField } from '../../components/FormField';
import { Input } from '../../components/Input';
import LanguageSwitcher from '../../components/LanguageSwitcher';
import { PasswordInput } from '../../components/PasswordInput';
import { useT } from '../../i18n';
import type { MessageKey } from '../../i18n';
import { useAuth } from '../auth';
import { landingFor } from '../paths';
import SkipLink from '../SkipLink';
import Logo from '../ui/Logo';
import styles from './PlatformLoginPage.module.css';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

type Problem = { key: MessageKey; minutes?: number };

/* What the person is told. It depends on the KIND of failure only — the server's English sentence is never shown, and a wrong
   e-mail and a wrong password get the very same message (so the page cannot be used to find out which e-mails exist). */
export function problemFor(error: unknown): Problem {
  if (error instanceof HttpError) {
    // «unexpected_response» ≥ 500 = an answer that is NOT in the server's own format: a proxy or gateway speaking because the server did not.
    if (error.isNetwork || (error.code === 'unexpected_response' && error.status >= 500)) return { key: 'auth.errors.network' };
    if (error.status === 401) return { key: 'auth.errors.invalidCredentials' };
    if (error.status === 403 && error.code === 'company_unavailable') return { key: 'auth.errors.unavailable' }; // only said AFTER a correct password
    if (error.status === 429) return { key: 'auth.errors.tooMany', minutes: Math.max(1, Math.ceil((error.retryAfterSeconds ?? 60) / 60)) };
  }
  return { key: 'auth.errors.generic' };
}

/* The ONE sign-in page, at /giris, for every kind of account (Owner, PM, Developer, platform administrator). Nobody says which they are: the server
   finds out from the account, and the place the person lands in comes from the session it answers with (landingFor). A person who is already
   signed in is sent straight to the right place, and one whose session just ended is told so. */
export default function SignInPage() {
  const { t } = useT();
  const auth = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const titleId = useId();
  const title: MessageKey = 'auth.signInTitle';
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [missing, setMissing] = useState<{ email?: MessageKey; password?: MessageKey }>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    document.title = `${t(title)} — CODR`;
  }, [t, title]);

  // After a failed attempt the focus goes back to the password field — but only once it is enabled again (a disabled field cannot take it).
  useEffect(() => {
    if (problem && !pending) passwordRef.current?.focus();
  }, [problem, pending]);

  const from = (location.state as { from?: unknown } | null)?.from;
  if (auth.state.status === 'signed-in') return <Navigate to={landingFor(auth.state.session, from)} replace />;
  const ended = auth.state.status === 'anonymous' && auth.state.reason === 'expired';
  // The first «who am I?» is still on its way: a person who IS signed in must not see (or start typing into) a sign-in form they do not need.
  const waiting = auth.state.status === 'loading';

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    const address = email.trim();
    const found: typeof missing = {};
    if (address === '') found.email = 'auth.errors.required';
    else if (!EMAIL.test(address)) found.email = 'auth.errors.invalidEmail';
    if (password === '') found.password = 'auth.errors.required';
    setMissing(found);
    setProblem(null);
    if (found.email) return void emailRef.current?.focus();
    if (found.password) return void passwordRef.current?.focus();

    setPending(true);
    try {
      const session = await auth.signIn(address, password);
      setPassword('');
      navigate(landingFor(session, from), { replace: true });
    } catch (error) {
      setPassword(''); // a failed attempt never leaves the typed password on the screen
      setProblem(problemFor(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className={styles.page}>
      <SkipLink />
      <div className={styles.split}>
        <aside className={styles.brand}>
          <Logo size="lg" tone="dark" />
          <div className={styles.brandCopy}>
            <p className={styles.tagline}>
              {t('auth.brandTagline1')} <em>{t('auth.brandTagline2')}</em>
            </p>
            <p className={styles.side}>{t('auth.brandSide')}</p>
            <ol className={styles.steps} aria-hidden="true">
              {(['auth.stepModule', 'auth.stepTask', 'auth.stepApproval', 'auth.stepDelivery', 'auth.stepClient'] as const).map((key) => (
                <li key={key}>{t(key)}</li>
              ))}
            </ol>
          </div>
        </aside>
        <div className={styles.formSide}>
          <header className={styles.header}>
            <LanguageSwitcher />
          </header>
          <main id="main" tabIndex={-1} className={styles.main}>
            <section className={styles.card} aria-labelledby={titleId}>
              <h1 id={titleId} className={styles.title}>
                {t(title)}
              </h1>
              <p className={styles.lead} {...(ended || waiting ? { role: 'status' } : {})}>
                {waiting ? t('common.loading') : ended ? t('auth.sessionEnded') : t('auth.signInLead')}
              </p>

              {waiting ? null : (
                <>
                  <form noValidate onSubmit={submit} className={styles.form}>
                    {/* always in the page, so a screen reader announces the text the moment it appears */}
                    <div role="alert" className={styles.alert} data-visible={problem ? 'true' : undefined}>
                      {problem ? (
                        <>
                          <span aria-hidden="true" className={styles.alertIcon}>
                            !
                          </span>
                          <span>{t(problem.key, problem.minutes !== undefined ? { minutes: problem.minutes } : undefined)}</span>
                        </>
                      ) : null}
                    </div>

                    <FormField label={t('auth.email')} required error={missing.email ? t(missing.email) : undefined}>
                      <Input ref={emailRef} type="email" name="email" autoComplete="username" inputMode="email" autoCapitalize="none" spellCheck={false} value={email} disabled={pending} onChange={(e) => setEmail(e.target.value)} />
                    </FormField>
                    <div className={styles.passwordBlock}>
                      <FormField label={t('auth.password')} required error={missing.password ? t(missing.password) : undefined}>
                        <PasswordInput ref={passwordRef} name="password" autoComplete="current-password" value={password} disabled={pending} onChange={(e) => setPassword(e.target.value)} />
                      </FormField>
                      <p className={styles.forgot}>
                        <Link to="/reset-password">{t('account.forgot')}</Link>
                      </p>
                    </div>

                    <Button type="submit" size="lg" fullWidth loading={pending}>
                      {pending ? t('auth.signingIn') : t('auth.signIn')}
                    </Button>
                  </form>
                  <p className={styles.invite}>{t('auth.inviteOnly')}</p>
                </>
              )}
            </section>
          </main>
        </div>
      </div>
    </div>
  );
}
