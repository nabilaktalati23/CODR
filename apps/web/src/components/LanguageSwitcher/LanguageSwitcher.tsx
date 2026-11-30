import { LOCALES, useT } from '../../i18n';
import styles from './LanguageSwitcher.module.css';

/* TR | EN | AR. Native buttons: Tab moves between them, Enter/Space switches.
   `quiet` is the lighter look for the app's top bar (no frame; the chosen language is underlined); the sign-in pages keep `outlined`.
   Each button carries its own `lang` and the language's full name as its accessible name (from lang.*). */
export default function LanguageSwitcher({ variant = 'outlined' }: { variant?: 'outlined' | 'quiet' }) {
  const { t, locale, setLocale } = useT();

  return (
    <div role="group" aria-label={t('lang.label')} className={styles.root} data-variant={variant}>
      {LOCALES.map((code) => (
        <button
          key={code}
          type="button"
          lang={code}
          aria-label={t(`lang.${code}`)}
          aria-pressed={code === locale}
          className={styles.button}
          onClick={() => setLocale(code)}
        >
          {code.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
