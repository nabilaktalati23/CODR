import { useState } from 'react';
import { useT } from '../../i18n';
import Input, { type InputProps } from '../Input/Input';
import styles from './PasswordInput.module.css';

export type PasswordInputProps = Omit<InputProps, 'type'> & {
  /** `current-password` when signing in, `new-password` when choosing one (it lets a password manager offer to generate / save). */
  autoComplete: 'current-password' | 'new-password';
};

/* A password field with a «show / hide» button (44px, keyboard reachable, `aria-pressed`). Hidden by default. It reads its id,
   description and invalid state from the surrounding <FormField>, like every other control. The browser must never «correct»
   or capitalise a password, so autocorrect / autocapitalize / spellcheck are off. */
export default function PasswordInput({ autoComplete, disabled, ...rest }: PasswordInputProps) {
  const { t } = useT();
  const [visible, setVisible] = useState(false);

  return (
    <div className={styles.root}>
      <Input {...rest} type={visible ? 'text' : 'password'} autoComplete={autoComplete} autoCapitalize="none" autoCorrect="off" spellCheck={false} disabled={disabled} />
      <button type="button" className={styles.toggle} aria-pressed={visible} aria-label={visible ? t('auth.hidePassword') : t('auth.showPassword')} disabled={disabled} onClick={() => setVisible((v) => !v)}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" aria-hidden="true">
          {visible ? (
            <>
              <path d="M3 3l18 18" />
              <path d="M10.6 6.2A9.8 9.8 0 0 1 12 6c5 0 8.5 4 9.5 6a14 14 0 0 1-2.2 3M6.5 7.6C4.5 9 3.2 10.9 2.5 12c1 2 4.5 6 9.5 6 1.5 0 2.8-.4 4-.9" />
              <path d="M9.9 10a3 3 0 0 0 4.1 4.1" />
            </>
          ) : (
            <>
              <path d="M2.5 12C3.5 10 7 6 12 6s8.5 4 9.5 6c-1 2-4.5 6-9.5 6S3.5 14 2.5 12z" />
              <circle cx="12" cy="12" r="3" />
            </>
          )}
        </svg>
      </button>
    </div>
  );
}
