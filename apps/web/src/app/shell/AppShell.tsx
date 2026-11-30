import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { HttpError } from '../../api';
import { Avatar } from '../../components/Avatar';
import LanguageSwitcher from '../../components/LanguageSwitcher';
import { Menu } from '../../components/Menu';
import { useT, type MessageKey } from '../../i18n';
import { useAuth } from '../auth';
import SkipLink from '../SkipLink';
import Icon, { type IconName } from '../ui/Icon';
import Logo from '../ui/Logo';
import styles from './AppShell.module.css';

/** `count` is a real number from the server; «orange» = something waits for this person, «quiet» = just a total. */
export type NavBadge = { count: number; tone: 'orange' | 'quiet' };
export type NavItem = { key: MessageKey; to: string; icon: IconName; end?: boolean; ready: boolean; badge?: NavBadge };
export type NavSection = { label: MessageKey; items: NavItem[] };
/** One step of «Platform › Şirketler › Şirket detayı». `label` is already translated; the last crumb is the page itself. */
export type Crumb = { label: string; to?: string };
/** The bell: one real number from the server with the place it leads to; `count` 0 means nothing is waiting, `null` means «not known (yet)» and claims nothing. */
export type Bell = { to: string; count: number | null; label: MessageKey };

/* Sidebar + top bar around every page of one area (platform administrator or company member). Wide screens: the sidebar is always there. Narrow screens: it is a
   disclosure — a «Menü» button (aria-expanded) opens it over the page; Esc or choosing a place closes it. */
export default function AppShell({ nav, crumbs, roleLabel, homePath, userName, companyName, searchTo, bell }: { nav: NavSection[]; crumbs: Crumb[]; roleLabel: string; homePath: string; userName: string; companyName?: string; searchTo?: string; bell?: Bell }) {
  const { t } = useT();
  const auth = useAuth();
  const location = useLocation();
  const navId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  // The menu is open only for the address it was opened on, so choosing a place (a new address) closes it with no effect needed.
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === location.key;
  const setOpen = (value: boolean) => setOpenAt(value ? location.key : null);
  // Opening it with the «Menü» button hands the keyboard to the first place in the menu (the menu sits after the whole top bar in the page order,
  // so Tab alone would walk through the bell, the languages and the account first). A click outside the menu closes it, like Esc does.
  const focusFirst = useRef(false);
  useEffect(() => {
    if (!open) return;
    if (focusFirst.current) {
      focusFirst.current = false;
      sidebar.current?.querySelector<HTMLElement>('ul a[href]')?.focus(); // the first place in a list — not the logo, which is hidden at this width
    }
    const away = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!sidebar.current?.contains(target) && !button.current?.contains(target)) setOpenAt(null);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);
  const [signOutFailed, setSignOutFailed] = useState<MessageKey | null>(null);
  const name = userName;
  const navigate = useNavigate();
  const [query, setQuery] = useState('');

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && open) {
      setOpen(false);
      button.current?.focus();
    }
  };

  async function signOut() {
    setSignOutFailed(null);
    try {
      await auth.signOut();
    } catch (error) {
      setSignOutFailed(error instanceof HttpError && error.isNetwork ? 'auth.errors.network' : 'auth.errors.generic');
    }
  }

  return (
    <div className={styles.shell} onKeyDown={onKeyDown}>
      <SkipLink />
      <header className={styles.topbar}>
        <button ref={button} type="button" className={styles.menuButton} aria-expanded={open} aria-controls={navId} onClick={() => {
            focusFirst.current = !open;
            setOpen(!open);
          }}>
          {t('shell.menu')}
        </button>
        <nav className={styles.crumbs} aria-label={t('shell.breadcrumb')}>
          <ol>
            {crumbs.map((crumb, index) => {
              const last = index === crumbs.length - 1;
              return (
                <Fragment key={`${index}-${crumb.label}`}>
                  <li>
                    {crumb.to ? (
                      <Link to={crumb.to}>{crumb.label}</Link>
                    ) : (
                      <span aria-current={last ? 'page' : undefined} data-last={last || undefined}>
                        {crumb.label}
                      </span>
                    )}
                  </li>
                  {last ? null : (
                    <li aria-hidden="true" className={styles.sep}>
                      ›
                    </li>
                  )}
                </Fragment>
              );
            })}
          </ol>
        </nav>
        <span className={styles.spacer} />
        {searchTo ? (
          <form
            role="search"
            className={styles.search}
            onSubmit={(event) => {
              event.preventDefault();
              const q = query.trim();
              navigate(q ? `${searchTo}?q=${encodeURIComponent(q)}` : searchTo);
            }}
          >
            <Icon name="search" size={17} />
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} aria-label={t('shell.search')} placeholder={t('shell.searchPlaceholder')} maxLength={80} />
          </form>
        ) : null}
        {bell ? (
          <Link to={bell.to} className={styles.bell} aria-label={bell.count === null ? t('shell.bell') : bell.count > 0 ? t(bell.label, { n: bell.count }) : `${t('shell.bell')}: ${t('shell.bellNone')}`}>
            <Icon name="bell" size={20} />
            {bell.count !== null && bell.count > 0 ? (
              <span className={styles.bellCount} aria-hidden="true">
                {bell.count > 99 ? '99+' : bell.count}
              </span>
            ) : null}
          </Link>
        ) : null}
        <LanguageSwitcher variant="quiet" />
        <span className={styles.account}>
          <Menu
            align="end"
            label={
              <span className={styles.user}>
                <Avatar name={name} size="sm" decorative />
                <span className={styles.userName}>{name}</span>
              </span>
            }
            items={[{ id: 'sign-out', label: t('auth.signOut'), onSelect: signOut }]}
          />
        </span>
      </header>

      <nav ref={sidebar} id={navId} className={styles.sidebar} aria-label={t('shell.mainNav')} data-open={open ? 'true' : undefined}>
        <div className={styles.brand}>
          <Link to={homePath} className={styles.brandLink}>
            <Logo tone="dark" />
          </Link>
          {companyName ? (
            <div className={styles.chip}>
              <span className={styles.chipMark} aria-hidden="true">
                {Array.from(companyName.trim())[0]?.toLocaleUpperCase() ?? ''}
              </span>
              <span className={styles.chipText}>
                <span className={styles.chipName}>{companyName}</span>
              </span>
            </div>
          ) : (
            <span className={styles.role}>{roleLabel}</span>
          )}
        </div>
        {nav.map((section) => (
          <div key={section.label} className={styles.section}>
            <h2 className={styles.sectionLabel}>{t(section.label)}</h2>
            <ul className={styles.list}>
              {section.items.map((item) => (
                <li key={item.to}>
                  {item.ready ? (
                    <NavLink to={item.to} end={item.end} className={styles.link}>
                      <Icon name={item.icon} size={19} />
                      <span>{t(item.key)}</span>
                      {item.badge ? (
                        <span className={styles.count} data-tone={item.badge.tone}>
                          {item.badge.count > 99 ? '99+' : item.badge.count}
                        </span>
                      ) : null}
                    </NavLink>
                  ) : (
                    <span className={`${styles.link} ${styles.soon}`} aria-disabled="true">
                      <Icon name={item.icon} size={19} />
                      <span>{t(item.key)}</span>
                      <span className={styles.soonTag}>{t('common.soon')}</span>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
        {name ? (
          <div className={styles.me}>
            <span className={styles.meAvatar}>
              <Avatar name={name} size="sm" decorative />
            </span>
            <span className={styles.meText}>
              <span className={styles.meName}>{name}</span>
              {companyName ? <span className={styles.role}>{roleLabel}</span> : null}
            </span>
          </div>
        ) : null}
      </nav>

      <main id="main" tabIndex={-1} className={styles.main}>
        <div role="alert" className={styles.alert} data-visible={signOutFailed ? 'true' : undefined}>
          {signOutFailed ? t(signOutFailed) : null}
        </div>
        {/* a new screen fades in; keyed by section (+ project) so moving between the tabs of one project does not replace it */}
        <div key={location.pathname.split('/').slice(0, 4).join('/')} className={styles.screen}>
          <Outlet />
        </div>
      </main>
    </div>
  );
}
