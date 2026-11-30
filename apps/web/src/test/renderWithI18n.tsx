import { render, type RenderResult } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { I18nProvider, type Locale } from '../i18n';

/** Renders `ui` under <I18nProvider>. Pass a locale to skip localStorage and start in that language. */
export function renderWithI18n(ui: ReactElement, locale?: Locale): RenderResult {
  const Wrapper = ({ children }: { children: ReactNode }) => <I18nProvider initialLocale={locale}>{children}</I18nProvider>;
  return render(ui, { wrapper: Wrapper });
}
