import { useLocation } from 'react-router';
import { getWorkOverview } from '../../api';
import { useT, type MessageKey } from '../../i18n';
import { useAuth } from '../auth';
import { PATHS } from '../paths';
import { useRemote } from '../useRemote';
import AppShell, { type Crumb, type NavItem, type NavSection } from './AppShell';

const TEAM = `${PATHS.memberHome}/ekip`;
const PROJECTS = `${PATHS.memberHome}/projeler`;
const CLIENTS = `${PATHS.memberHome}/musteriler`;
const MY_TASKS = `${PATHS.memberHome}/gorevlerim`;
const REVIEW = `${PATHS.memberHome}/inceleme`;
const ROLE_LABEL: Record<'owner' | 'pm' | 'developer', MessageKey> = { owner: 'member.roleOwner', pm: 'member.rolePm', developer: 'member.roleDeveloper' };

/* The company workspace's menu, grouped as in the approved walkthrough: «Çalışma» (daily work) and «Kayıtlar» (records). Places that are not built
   yet are shown as «Yakında», never as links. What each role sees (the pages themselves stay protected by the server, and say so if reached by address):
     Owner/Admin: everything, including «Ayarlar» (company settings are theirs alone);
     PM:          work + «Müşteriler» and «Ekip» (reads the team; only the Owner invites or disables);
     developer:   only «Genel Bakış», «Görevlerim», «Projeler».
   Anything else — no known role — gets «Genel Bakış» only: the menu never opens up by default. The numbers are real, from the same overview as the bell. */
type Role = 'owner' | 'pm' | 'developer';
type Counts = { projects: number; mine: number; review: number } | null;
const navFor = (role: Role | null, counts: Counts): NavSection[] => {
  const badge = (count: number | undefined, tone: 'orange' | 'quiet') => (count ? { count, tone } : undefined);
  const overview: NavItem = { key: 'shell.overview', to: PATHS.memberHome, icon: 'grid', end: true, ready: true };
  const projects: NavItem = { key: 'member.navProjects', to: PROJECTS, icon: 'folder', ready: true, badge: badge(counts?.projects, 'quiet') };
  const myTasks: NavItem = { key: 'member.navMyTasks', to: MY_TASKS, icon: 'file', ready: true, badge: badge(counts?.mine, 'orange') };
  if (role === 'developer') return [{ label: 'member.navWork', items: [overview, myTasks, projects] }];
  if (role !== 'owner' && role !== 'pm') return [{ label: 'member.navWork', items: [overview] }];
  const review: NavItem = { key: 'member.navReview', to: REVIEW, icon: 'edit', ready: true, badge: badge(counts?.review, 'orange') };
  const records: NavItem[] = [
    { key: 'member.navClients', to: CLIENTS, icon: 'building', ready: true },
    { key: 'member.navTeam', to: TEAM, icon: 'users', ready: true },
    ...(role === 'owner' ? [{ key: 'member.navSettings' as const, to: `${PATHS.memberHome}/ayarlar`, icon: 'cog' as const, ready: false }] : []),
  ];
  return [
    { label: 'member.navWork', items: [overview, projects, myTasks, review] },
    { label: 'member.navRecords', items: records },
  ];
};

/** The company members' frame: same sidebar / top bar as the platform area, with the company name as the root of the breadcrumb. */
export default function MemberShell() {
  const { t } = useT();
  const { state } = useAuth();
  const { pathname } = useLocation();
  const overview = useRemote(getWorkOverview);
  const session = state.status === 'signed-in' && state.session.kind === 'user' ? state.session : null;
  const here = pathname === TEAM ? t('team.title') : pathname === CLIENTS ? t('clients.title') : pathname === MY_TASKS ? t('myTasks.title') : pathname === REVIEW ? t('review.title') : pathname === PROJECTS || pathname.startsWith(PROJECTS + '/') ? t('projects.title') : t('shell.overview');
  const crumbs: Crumb[] = [{ label: session?.company.name ?? 'CODR', to: pathname === PATHS.memberHome ? undefined : PATHS.memberHome }];
  // a single project: «Şirket › Projeler › Proje ayrıntısı»
  if (pathname.startsWith(PROJECTS + '/')) crumbs.push({ label: here, to: PROJECTS }, { label: pathname.endsWith('/blueprint') ? t('blueprint.title') : t('projectPage.crumb') });
  else crumbs.push({ label: here });

  // The bell shows what waits for THIS person: a manager sees the tasks waiting for review, a developer the tasks returned to them.
  const role = session?.user.role ?? null;
  const o = overview.state.status === 'ready' ? overview.state.data : null;
  const bell = role === 'developer' ? { to: MY_TASKS, count: o ? o.mine.returned : null, label: 'shell.bellMine' as const } : { to: REVIEW, count: o ? o.review.waiting : null, label: 'shell.bellReview' as const };

  return <AppShell searchTo={PROJECTS} bell={role ? bell : undefined} nav={navFor(role, o ? { projects: o.projects.active, mine: o.mine.open, review: o.review.waiting } : null)} crumbs={crumbs} roleLabel={session ? t(ROLE_LABEL[session.user.role]) : ''} homePath={PATHS.memberHome} companyName={session?.company.name} userName={session?.user.name ?? ''} />;
}
