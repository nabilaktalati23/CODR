import { useLocation } from 'react-router';
import { useT } from '../../i18n';
import { useAuth } from '../auth';
import { PATHS } from '../paths';
import AppShell, { type Crumb, type NavSection } from './AppShell';

const COMPANIES = `${PATHS.platformHome}/sirketler`;
const AUDIT = `${PATHS.platformHome}/denetim`;

/* The platform administrator's menu, grouped like the approved kit. */
const NAV: NavSection[] = [
  {
    label: 'shell.sectionPlatform',
    items: [
      { key: 'shell.overview', to: PATHS.platformHome, icon: 'grid', end: true, ready: true },
      { key: 'shell.companies', to: COMPANIES, icon: 'building', ready: true },
    ],
  },
  { label: 'shell.sectionRecords', items: [{ key: 'shell.audit', to: AUDIT, icon: 'file', ready: true }] },
];

/** The platform administrator's frame (sidebar «Platform», breadcrumb «Platform › Şirketler › Şirket detayı»). */
export default function PlatformShell() {
  const { t } = useT();
  const { state } = useAuth();
  const { pathname } = useLocation();
  const name = state.status === 'signed-in' && state.session.kind === 'platform_admin' ? state.session.admin.name : '';

  const root: Crumb = { label: t('shell.platform') };
  const companies: Crumb = { label: t('shell.companies') };
  const crumbs: Crumb[] =
    pathname === AUDIT
      ? [root, { label: t('shell.audit') }]
      : pathname === COMPANIES
        ? [root, companies]
        : pathname === `${COMPANIES}/yeni`
          ? [root, { ...companies, to: COMPANIES }, { label: t('newCompany.title') }]
          : pathname.startsWith(`${COMPANIES}/`)
            ? [root, { ...companies, to: COMPANIES }, { label: t('shell.crumbCompany') }]
            : [root, { label: t('shell.overview') }];

  return <AppShell nav={NAV} crumbs={crumbs} roleLabel={t('shell.roleAdmin')} homePath={PATHS.platformHome} userName={name} />;
}
