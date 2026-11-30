import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { getApprovals, getMyTasks, getReviewQueue, getWorkOverview, type MyTask, type Period, type PlanArea, type ReviewItem, type TaskStatus, type WorkOverview } from '../../api';
import AreaTag from '../../components/AreaTag/AreaTag';
import { Badge } from '../../components/Badge';
import Progress from '../../components/Progress/Progress';
import { Table } from '../../components/Table';
import { useT, type MessageKey } from '../../i18n';
import { formatAgo, formatDate, formatNumber, formatPercent, formatWaiting } from '../../i18n/format';
import { useAuth } from '../auth';
import { PageHead, Panel, StatCard, type Trend } from '../ui/blocks';
import { AreaChart, DonutChart } from '../ui/charts';
import RouterButtonLink from '../ui/RouterButtonLink';
import { useRemote } from '../useRemote';
import { STATUS_LABEL } from './projects/useBoard';
import styles from './MemberHomePage.module.css';

// the area colours of the design system (FE blue = info, BE gold = warn, DB green = ok, TS rose = bad), always next to the text label
const AREA_TONE: Record<PlanArea, 'info' | 'warn' | 'ok' | 'bad'> = { fe: 'info', be: 'warn', db: 'ok', ts: 'bad' };
const AREA_LABEL: Record<PlanArea, MessageKey> = { fe: 'area.fe', be: 'area.be', db: 'area.db', ts: 'area.ts' };

/* «Genel Bakış» of the company workspace (the approved walkthrough's dashboards). Owner/Admin and PM see the manager's page — the review
   queue, technical progress, project health, recent activity; a developer sees theirs — open tasks, what came back, recent activity.
   Every figure is counted by the server (GET /overview, D-38) over the projects this person sees; nothing here is invented, and what is not
   built yet (readiness, client links, change requests) has no card at all. */
/** «Approved in the last 7 days» against the 7 days before; nothing is shown when neither week had an approval. */
function weekTrend(week: { approved: number; approvedBefore: number }, t: ReturnType<typeof useT>['t'], locale: ReturnType<typeof useT>['locale']): Trend | undefined {
  if (week.approved === 0 && week.approvedBefore === 0) return undefined;
  const delta = week.approved - week.approvedBefore;
  const direction = delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : '';
  // a signed figure («+20») keeps its sign in front when the sentence runs right-to-left (Arabic): LRI … PDI isolates it
  const figure = `${sign}${formatNumber(locale, Math.abs(delta))}`;
  return { direction, text: t('dash.kpiWeek', { count: formatNumber(locale, week.approved), delta: delta === 0 ? t('dash.kpiWeekSame') : locale === 'ar' ? `⁦${figure}⁩` : figure }) };
}

export default function MemberHomePage() {
  const { t } = useT();
  const { state } = useAuth();
  const session = state.status === 'signed-in' && state.session.kind === 'user' ? state.session : null;

  useEffect(() => {
    document.title = `${t('shell.overview')} — CODR`;
  }, [t]);

  if (!session) return null;
  return session.user.role === 'developer' ? <DeveloperHome name={session.user.name} company={session.company.name} /> : <ManagerHome name={session.user.name} company={session.company.name} />;
}

function Failed({ title, lead }: { title: string; lead: string }) {
  const { t } = useT();
  return (
    <>
      <PageHead title={title} lead={lead} />
      <div role="alert" className={styles.failure}>
        {t('overview.loadFailed')}
      </div>
    </>
  );
}

function Activity({ items }: { items: WorkOverview['activity'] }) {
  const { t, locale } = useT();
  return (
    <Panel title={t('dash.activityTitle')} icon="clock" aside={formatNumber(locale, items.length)}>
      {items.length === 0 ? <p className={styles.muted}>{t('dash.activityNone')}</p> : null}
      <ul className={styles.activity}>
        {items.map((a) => {
          const text =
            a.kind === 'status' && a.to
              ? t('dash.actMove', { name: a.actor.name, task: a.task.title, to: t(STATUS_LABEL[a.to as TaskStatus]) })
              : a.kind === 'comment'
                ? t('dash.actComment', { name: a.actor.name, task: a.task.title })
                : t(a.fileAdded ? 'dash.actAdded' : 'dash.actRemoved', { name: a.actor.name, task: a.task.title });
          return (
            <li key={a.id}>
              <Link to={`/panel/projeler/${a.project.id}/gorevler/${a.task.id}`} className={styles.link}>
                {text}
              </Link>
              <span className={styles.when}>
                {a.project.key} · {formatAgo(locale, a.at)}
              </span>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function ManagerHome({ name, company }: { name: string; company: string }) {
  const { t, locale } = useT();
  const overview = useRemote(getWorkOverview);
  const queue = useRemote(useCallback(() => getReviewQueue().then((r) => r.slice(0, 5)), []));
  const today = formatDate(locale, new Date().toISOString().slice(0, 10));
  const lead = t('dash.dateLine', { date: today, company });

  if (overview.state.status === 'loading') {
    return (
      <>
        <PageHead title={t('shell.overview')} lead={lead} />
        <p role="status" className={styles.muted}>
          {t('common.loading')}
        </p>
      </>
    );
  }
  if (overview.state.status === 'failed') return <Failed title={t('shell.overview')} lead={lead} />;

  const o = overview.state.data;
  const waiting = o.review.waiting;
  const age = o.review.oldestSince ? formatWaiting(locale, o.review.oldestSince) : '';
  const items = queue.state.status === 'ready' ? queue.state.data : [];

  return (
    <>
      <PageHead
        title={waiting > 0 ? t('dash.greetReview', { name, count: formatNumber(locale, waiting) }) : t('dash.greetReviewNone', { name })}
        lead={lead}
        actions={
          <RouterButtonLink href="/panel/projeler?yeni=1" variant="primary">
            {t('projects.new')}
          </RouterButtonLink>
        }
      />

      <div className={styles.kpis}>
        <StatCard label={t('dash.kpiProjects')} value={formatNumber(locale, o.projects.active)} note={o.projects.overdue > 0 ? t('dash.kpiProjectsNote', { count: formatNumber(locale, o.projects.overdue) }) : t('dash.kpiProjectsNoteOk')} />
        <StatCard label={t('dash.kpiReview')} value={<span className={waiting > 0 ? styles.hot : undefined}>{formatNumber(locale, waiting)}</span>} note={waiting > 0 ? t('dash.kpiReviewNote', { age }) : t('dash.kpiReviewNoteNone')} />
        <StatCard label={t('dash.kpiProgress')} value={o.tasks.percent === null ? '—' : formatPercent(locale, o.tasks.percent / 100)} note={o.tasks.total > 0 ? t('dash.kpiProgressNote', { done: formatNumber(locale, o.tasks.done), total: formatNumber(locale, o.tasks.total) }) : t('dash.kpiProgressNone')} trend={weekTrend(o.week, t, locale)} />
        <StatCard label={t('dash.kpiOverdue')} value={formatNumber(locale, o.projects.overdue)} note={o.projects.overdue > 0 ? t('dash.kpiOverdueNote') : t('dash.kpiOverdueNone')} />
      </div>

      <div className={styles.grid}>
        <div className={styles.main}>
          <Panel title={t('dash.queueTitle')} icon="edit" aside={t('dash.queueAside')}>
            {queue.state.status === 'loading' ? <p className={styles.muted}>{t('common.loading')}</p> : null}
            {queue.state.status === 'failed' ? <p role="alert" className={styles.alertText}>{t('overview.loadFailed')}</p> : null}
            {queue.state.status === 'ready' && items.length === 0 ? <p className={styles.muted}>{t('dash.queueEmpty')}</p> : null}
            {items.length > 0 ? <QueueTable items={items} /> : null}
            {waiting > items.length && items.length > 0 ? (
              <p className={styles.more}>
                <Link to="/panel/inceleme" className={styles.link}>
                  {t('dash.viewAll')} ({formatNumber(locale, waiting)})
                </Link>
              </p>
            ) : null}
          </Panel>

          <ApprovalsPanel />

          <Panel title={t('dash.healthTitle')} icon="folder" aside={t('dash.healthAside')}>
            {o.health.length === 0 ? <p className={styles.muted}>{t('dash.healthNone')}</p> : null}
            {o.health.length > 0 ? (
              <Table caption={t('dash.healthTitle')} hideCaption>
                <thead>
                  <tr>
                    <th scope="col">{t('dash.colProject')}</th>
                    <th scope="col">{t('dash.colProgress')}</th>
                    <th scope="col">{t('dash.colDone')}</th>
                    <th scope="col">{t('dash.colDue')}</th>
                  </tr>
                </thead>
                <tbody>
                  {o.health.map((h) => (
                    <tr key={h.id}>
                      <th scope="row">
                        <Link to={`/panel/projeler/${h.id}`} className={styles.link}>
                          {h.name}
                        </Link>
                        <span className={styles.sub}>{h.client ?? h.key}</span>
                      </th>
                      <td className={styles.bar}>{h.percent === null ? <span className={styles.muted}>{t('dash.areaNone')}</span> : <Progress value={h.percent} aria-label={t('dash.progressFor', { name: h.name })} tone={h.overdue ? 'orange' : 'petrol'} />}</td>
                      <td className={styles.num}>
                        {formatNumber(locale, h.done)}/{formatNumber(locale, h.total)}
                      </td>
                      <td>
                        {h.overdue ? <Badge tone="bad">{t('dash.late')}</Badge> : null}
                        <span className={styles.sub}>{h.dueDate ? formatDate(locale, h.dueDate) : t('dash.noDue')}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            ) : null}
          </Panel>
        </div>

        <div className={styles.side}>
          <Panel title={t('dash.chartStatusTitle')} icon="pie" aside={t('dash.chartStatusAside', { count: formatNumber(locale, o.tasks.total) })}>
            {o.tasks.total === 0 ? (
              <p className={styles.muted}>{t('dash.chartStatusNone')}</p>
            ) : (
              <DonutChart
                label={t('dash.chartStatusAlt', { count: formatNumber(locale, o.tasks.total) })}
                center={o.tasks.percent === null ? '—' : formatPercent(locale, o.tasks.percent / 100)}
                slices={[
                  { key: 'todo', label: t(STATUS_LABEL.todo), value: o.tasks.todo, color: 'var(--muted)' },
                  { key: 'in_progress', label: t(STATUS_LABEL.in_progress), value: o.tasks.inProgress, color: 'var(--info)' },
                  { key: 'in_review', label: t(STATUS_LABEL.in_review), value: o.tasks.inReview, color: 'var(--orange)' },
                  { key: 'done', label: t(STATUS_LABEL.done), value: o.tasks.done, color: 'var(--ok)' },
                ]}
              />
            )}
          </Panel>
          <Panel title={t('dash.areasTitle')} icon="pie" aside={t('dash.areasAside', { done: formatNumber(locale, o.tasks.done), total: formatNumber(locale, o.tasks.total) })}>
            <ul className={styles.areas}>
              {o.areas.map((a) => (
                <li key={a.area}>
                  <div className={styles.areaHead}>
                    <AreaTag area={a.area} />
                    <span className={styles.note}>{a.percent === null ? t('dash.areaNone') : t('dash.areaLine', { done: formatNumber(locale, a.done), total: formatNumber(locale, a.total), percent: formatPercent(locale, a.percent / 100) })}</span>
                  </div>
                  {a.percent === null ? null : <Progress value={a.percent} showValue={false} tone={AREA_TONE[a.area]} aria-label={t(AREA_LABEL[a.area])} />}
                </li>
              ))}
            </ul>
            <p className={styles.footnote}>{t('dash.areasNote')}</p>
          </Panel>
          <Activity items={o.activity} />
        </div>
      </div>
    </>
  );
}

const PERIODS: Array<{ period: Period; label: MessageKey; range: MessageKey }> = [
  { period: 'day', label: 'dash.periodDay', range: 'dash.rangeDay' },
  { period: 'week', label: 'dash.periodWeek', range: 'dash.rangeWeek' },
  { period: 'month', label: 'dash.periodMonth', range: 'dash.rangeMonth' },
];

/* «Onay eğilimi» with its own period filter (day / week / month). Only this panel reloads when the period changes; the answer is the
   server's real count for that window, and an answer for another period is never drawn under the selected one. */
function ApprovalsPanel() {
  const { t, locale } = useT();
  const [period, setPeriod] = useState<Period>('week');
  const { state } = useRemote(useCallback(() => getApprovals(period), [period]));
  const current = PERIODS.find((p) => p.period === period)!;
  const range = t(current.range);
  const ready = state.status === 'ready' && state.data.period === period ? state.data : null;
  return (
    <Panel title={t('dash.chartApprovalsTitle')} icon="clock" aside={range}>
      <div role="group" aria-label={t('dash.periodGroup')} className={styles.periods}>
        {PERIODS.map((p) => (
          <button key={p.period} type="button" className={styles.period} aria-pressed={p.period === period} onClick={() => setPeriod(p.period)}>
            {t(p.label)}
          </button>
        ))}
      </div>
      {state.status === 'failed' ? <p role="alert" className={styles.alertText}>{t('dash.chartApprovalsFailed')}</p> : null}
      {state.status !== 'failed' && !ready ? <p role="status" className={styles.muted}>{t('common.loading')}</p> : null}
      {ready && ready.total === 0 ? <p className={styles.muted}>{t('dash.chartApprovalsNone', { range })}</p> : null}
      {ready && ready.total > 0 ? <AreaChart points={ready.buckets} hourly={period === 'day'} label={t('dash.chartApprovalsAlt', { range, count: formatNumber(locale, ready.total) })} /> : null}
    </Panel>
  );
}

function QueueTable({ items }: { items: ReviewItem[] }) {
  const { t, locale } = useT();
  return (
    <Table caption={t('dash.queueTitle')} hideCaption>
      <thead>
        <tr>
          <th scope="col">{t('dash.colTask')}</th>
          <th scope="col">{t('dash.colProject')}</th>
          <th scope="col">{t('dash.colDev')}</th>
          <th scope="col">{t('dash.colWait')}</th>
          <th scope="col" aria-label={t('dash.open')} />
        </tr>
      </thead>
      <tbody>
        {items.map((item) => (
          <tr key={item.id}>
            <th scope="row">
              <Link to={`/panel/projeler/${item.project.id}/gorevler/${item.id}`} className={styles.link}>
                {item.title}
              </Link>
              <span className={styles.sub}>
                <AreaTag area={item.area} />
              </span>
            </th>
            <td>{item.project.key}</td>
            <td>{item.assignee ? item.assignee.name : t('editor.unassigned')}</td>
            <td>{formatWaiting(locale, item.statusChangedAt)}</td>
            <td>
              <RouterButtonLink href={`/panel/projeler/${item.project.id}/gorevler/${item.id}`} variant="outline" aria-label={t('dash.openFor', { name: item.title })}>
                {t('dash.open')}
              </RouterButtonLink>
            </td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

function DeveloperHome({ name, company }: { name: string; company: string }) {
  const { t, locale } = useT();
  const overview = useRemote(getWorkOverview);
  const mine = useRemote(getMyTasks);
  const lead = t('dash.dateLine', { date: formatDate(locale, new Date().toISOString().slice(0, 10)), company });

  if (overview.state.status === 'loading') {
    return (
      <>
        <PageHead title={t('shell.overview')} lead={lead} />
        <p role="status" className={styles.muted}>
          {t('common.loading')}
        </p>
      </>
    );
  }
  if (overview.state.status === 'failed') return <Failed title={t('shell.overview')} lead={lead} />;

  const o = overview.state.data;
  const open = mine.state.status === 'ready' ? mine.state.data.filter((x) => x.status !== 'done') : [];
  const returned = open.filter((x) => x.returnedReason !== null);
  const list = [...returned, ...open.filter((x) => x.returnedReason === null)].slice(0, 6);

  return (
    <>
      <PageHead title={o.mine.open > 0 ? t('dash.greetDev', { name, count: formatNumber(locale, o.mine.open) }) : t('dash.greetDevNone', { name })} lead={lead} />

      <div className={styles.kpis3}>
        <StatCard label={t('dash.kpiOpen')} value={formatNumber(locale, o.mine.open)} note={t('dash.kpiOpenNote')} />
        <StatCard label={t('dash.kpiMyReview')} value={formatNumber(locale, o.mine.inReview)} note={t('dash.kpiMyReviewNote')} />
        <StatCard label={t('dash.kpiReturned')} value={<span className={o.mine.returned > 0 ? styles.hot : undefined}>{formatNumber(locale, o.mine.returned)}</span>} note={t('dash.kpiReturnedNote')} />
      </div>

      <div className={styles.grid}>
        <div className={styles.main}>
          {returned.length > 0 ? (
            <Panel title={t('dash.returnedTitle')} icon="edit" aside={t('dash.returnedAside')}>
              <ul className={styles.returnedList}>
                {returned.map((x) => (
                  <li key={x.id}>
                    <Link to={`/panel/projeler/${x.project.id}/gorevler/${x.id}`} className={styles.link}>
                      {x.title}
                    </Link>
                    <span className={styles.sub}>{x.project.key}</span>
                    <p className={styles.returnedReason}>{t('tasks.returned', { reason: x.returnedReason ?? '' })}</p>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}
          <Panel title={t('dash.myTitle')} icon="file" aside={t('dash.myAside')}>
            {mine.state.status === 'loading' ? <p className={styles.muted}>{t('common.loading')}</p> : null}
            {mine.state.status === 'failed' ? <p role="alert" className={styles.alertText}>{t('overview.loadFailed')}</p> : null}
            {mine.state.status === 'ready' && list.length === 0 ? <p className={styles.muted}>{t('dash.myNone')}</p> : null}
            {list.length > 0 ? <MyList tasks={list} /> : null}
            <p className={styles.more}>
              <Link to="/panel/gorevlerim" className={styles.link}>
                {t('dash.viewMine')}
              </Link>
            </p>
          </Panel>
        </div>
        <div className={styles.side}>
          <Activity items={o.activity} />
        </div>
      </div>
    </>
  );
}

function MyList({ tasks }: { tasks: MyTask[] }) {
  const { t } = useT();
  return (
    <Table caption={t('dash.myTitle')} hideCaption>
      <thead>
        <tr>
          <th scope="col">{t('dash.colTask')}</th>
          <th scope="col">{t('dash.colProject')}</th>
          <th scope="col">{t('projectPage.labelStatus')}</th>
        </tr>
      </thead>
      <tbody>
        {tasks.map((x) => (
          <tr key={x.id}>
            <th scope="row">
              <Link to={`/panel/projeler/${x.project.id}/gorevler/${x.id}`} className={styles.link}>
                {x.title}
              </Link>
              <span className={styles.sub}>
                <AreaTag area={x.area} />
              </span>
            </th>
            <td>{x.project.key}</td>
            <td>{t(STATUS_LABEL[x.status])}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
