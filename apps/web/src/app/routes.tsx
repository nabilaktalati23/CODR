import type { ReactNode } from 'react';
import { Navigate, useLocation, type Location, type RouteObject } from 'react-router';
import { useT } from '../i18n';
import { isMember, isPlatformAdmin, useAuth, type AuthState } from './auth';
import ActivatePage from './pages/account/ActivatePage';
import ResetPasswordPage from './pages/account/ResetPasswordPage';
import MemberHomePage from './pages/MemberHomePage';
import ClientsPage from './pages/clients/ClientsPage';
import BlueprintPage from './pages/projects/BlueprintPage';
import { BoardTab } from './pages/projects/BoardTab';
import { DeliveryTab } from './pages/projects/DeliveryTab';
import { ReleasePage } from './pages/projects/ReleasePage';
import { ReleasesTab } from './pages/projects/ReleasesTab';
import ProjectDetailPage, { OverviewTab, PlanTab } from './pages/projects/ProjectDetailPage';
import { TaskPage } from './pages/projects/TaskPage';
import { TasksTab } from './pages/projects/TasksTab';
import MyTasksPage from './pages/work/MyTasksPage';
import ReviewQueuePage from './pages/work/ReviewQueuePage';
import ProjectsPage from './pages/projects/ProjectsPage';
import TeamPage from './pages/team/TeamPage';
import NotFoundPage from './pages/NotFoundPage';
import CompanyDetailPage from './pages/company/CompanyDetailPage';
import NewCompanyPage from './pages/company/NewCompanyPage';
import PlatformAuditPage from './pages/PlatformAuditPage';
import PlatformCompaniesPage from './pages/PlatformCompaniesPage';
import PlatformOverviewPage from './pages/PlatformOverviewPage';
import SignInPage from './pages/SignInPage';
import MemberShell from './shell/MemberShell';
import PlatformShell from './shell/PlatformShell';
import { PATHS } from './paths';

/** Shown while the first «who am I?» is in flight. A polite status, not an empty screen. */
function Waiting() {
  const { t } = useT();
  return (
    <p role="status" style={{ padding: 'var(--space-6)' }}>
      {t('common.loading')}
    </p>
  );
}

/** To the ONE sign-in page, remembering where the person was heading — unless they have just chosen to sign out (the next person to sign in
    starts at the home of their own kind of account). Somebody signed in with ANOTHER kind of account is handled by the sign-in page, which
    sends them to their own space. */
function toSignIn(state: AuthState, location: Location) {
  const left = state.status === 'anonymous' && state.reason === 'signed-out';
  return <Navigate to={PATHS.login} replace {...(left ? {} : { state: { from: `${location.pathname}${location.search}` } })} />;
}

/** The old platform sign-in address: no page of its own, it forwards to the ONE sign-in page (keeping where the person was heading). */
function LegacyPlatformLogin() {
  const location = useLocation();
  return <Navigate to={PATHS.login} replace state={location.state} />;
}

/** Only a signed-in PLATFORM administrator gets in. Anyone else is sent to sign in and brought back to where they wanted to go. */
export function RequirePlatformAdmin({ children }: { children: ReactNode }) {
  const { state } = useAuth();
  const location = useLocation();
  if (state.status === 'loading') return <Waiting />;
  if (!isPlatformAdmin(state)) return toSignIn(state, location);
  return <>{children}</>;
}

/** Only a signed-in COMPANY MEMBER gets in. Anyone else is sent to sign in and brought back to where they wanted to go. */
export function RequireMember({ children }: { children: ReactNode }) {
  const { state } = useAuth();
  const location = useLocation();
  if (state.status === 'loading') return <Waiting />;
  if (!isMember(state)) return toSignIn(state, location);
  return <>{children}</>;
}

export function appRoutes(): RouteObject[] {
  return [
    // «/» is the PUBLIC landing page: a separate static site (prototypes/landing) that the reverse proxy serves in production and the Vite server serves
    // in development, both BEFORE this app is asked. Only if the app itself is asked for «/», the person goes to the ONE sign-in page.
    { path: PATHS.home, element: <Navigate to={PATHS.login} replace /> },
    { path: PATHS.legacyPlatformLogin, element: <LegacyPlatformLogin /> },
    { path: PATHS.login, element: <SignInPage /> },
    {
      path: PATHS.memberHome,
      element: (
        <RequireMember>
          <MemberShell />
        </RequireMember>
      ),
      children: [
        { index: true, element: <MemberHomePage /> },
        { path: 'projeler', element: <ProjectsPage /> },
        {
          path: 'projeler/:id',
          element: <ProjectDetailPage />,
          children: [
            { index: true, element: <OverviewTab /> },
            { path: 'plan', element: <PlanTab /> },
            { path: 'gorevler', element: <TasksTab /> },
            { path: 'gorevler/:taskId', element: <TaskPage /> },
            { path: 'pano', element: <BoardTab /> },
            { path: 'teslimat', element: <DeliveryTab /> },
            { path: 'surumler', element: <ReleasesTab /> },
            { path: 'surumler/:releaseId', element: <ReleasePage /> },
          ],
        },
        { path: 'projeler/:id/blueprint', element: <BlueprintPage /> },
        { path: 'musteriler', element: <ClientsPage /> },
        { path: 'gorevlerim', element: <MyTasksPage /> },
        { path: 'inceleme', element: <ReviewQueuePage /> },
        { path: 'ekip', element: <TeamPage /> },
      ],
    },
    { path: '/activate', element: <ActivatePage /> },
    { path: '/reset-password', element: <ResetPasswordPage /> },
    {
      path: PATHS.platformHome,
      element: (
        <RequirePlatformAdmin>
          <PlatformShell />
        </RequirePlatformAdmin>
      ),
      children: [
        { index: true, element: <PlatformOverviewPage /> },
        { path: 'sirketler', element: <PlatformCompaniesPage /> },
        { path: 'denetim', element: <PlatformAuditPage /> },
        { path: 'sirketler/yeni', element: <NewCompanyPage /> },
        { path: 'sirketler/:id', element: <CompanyDetailPage /> },
      ],
    },
    { path: '*', element: <NotFoundPage /> },
  ];
}
