import { render } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import AuthProvider from '../app/AuthProvider';
import { appRoutes } from '../app/routes';
import { I18nProvider, type Locale } from '../i18n';

type Entry = string | { pathname: string; state?: unknown };

/** The whole application (language, session, router) on an in-memory address. */
export function renderApp(entry: Entry = '/', locale?: Locale) {
  const router = createMemoryRouter(appRoutes(), { initialEntries: [entry] });
  const view = render(
    <I18nProvider initialLocale={locale}>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </I18nProvider>,
  );
  return { ...view, router };
}
