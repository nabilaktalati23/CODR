import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { getReviewQueue, type ReviewItem } from '../../../api';
import AreaTag from '../../../components/AreaTag/AreaTag';
import { Badge, type BadgeTone } from '../../../components/Badge';
import { useT, type MessageKey } from '../../../i18n';
import { formatDateTime, formatNumber } from '../../../i18n/format';
import { PageHead, Panel, StateBlock } from '../../ui/blocks';
import RouterButtonLink from '../../ui/RouterButtonLink';
import { PATHS } from '../../paths';
import { useRemote } from '../../useRemote';
import { useMoves } from '../projects/useBoard';
import styles from './Work.module.css';

const PRIORITY_LABEL: Record<ReviewItem['priority'], MessageKey> = { low: 'plan.priorityLow', medium: 'plan.priorityMedium', high: 'plan.priorityHigh' };
const PRIORITY_TONE: Record<ReviewItem['priority'], BadgeTone> = { low: 'neutral', medium: 'info', high: 'orange' };

/* «İnceleme»: what waits for the manager's decision — the Owner/Admin sees every active project, a project manager their own (D-36).
   The oldest comes first; a decision is the same move the board makes (approve, or send back with a reason). A developer who opens the
   address gets a plain sentence: the server answers him 403. */
export default function ReviewQueuePage() {
  const { t, locale } = useT();
  const { state } = useRemote(getReviewQueue);
  const [local, setLocal] = useState<{ base: ReviewItem[]; items: ReviewItem[] } | null>(null);
  const loaded = state.status === 'ready' ? state.data : null;
  const items = loaded ? (local && local.base === loaded ? local.items : loaded) : null;
  const refresh = async () => {
    const fresh = await getReviewQueue();
    if (loaded) setLocal({ base: loaded, items: fresh });
  };
  const moves = useMoves(
    (task) => (items ?? []).find((x) => x.id === task.id)?.project.id ?? '',
    () => void refresh().catch(() => undefined),
    refresh,
  );

  useEffect(() => {
    document.title = `${t('review.title')} — CODR`;
  }, [t]);

  const head = <PageHead title={t('review.title')} lead={t('review.lead')} />;
  if (state.status === 'loading') {
    return (
      <>
        {head}
        <p role="status" className={styles.muted}>
          {t('common.loading')}
        </p>
      </>
    );
  }
  if (state.status === 'failed' && state.http === 403) {
    return (
      <StateBlock kind="forbidden" icon="lock" title={t('state.forbiddenTitle')} reason={t('review.noAccess')} code={t('state.forbiddenCode')} action={<RouterButtonLink href={PATHS.memberHome} variant="outline">{t('state.backHome')}</RouterButtonLink>} />
    );
  }
  if (state.status === 'failed' || !items) {
    return (
      <>
        {head}
        <div role="alert" className={styles.failure}>
          {t('overview.loadFailed')} {state.status === 'failed' ? t(state.message) : ''}
        </div>
      </>
    );
  }

  return (
    <>
      {head}
      <p role="status" className={styles.message}>
        {moves.message}
      </p>
      <div role="alert" className={styles.alert} data-visible={moves.problem ? 'true' : undefined}>
        {moves.problem ? t(moves.problem.key, moves.problem.params) : null}
      </div>
      <Panel title={t('review.caption')} icon="edit" aside={formatNumber(locale, items.length)}>
        {items.length === 0 ? (
          <StateBlock kind="empty" icon="edit" title={t('review.emptyTitle')} reason={t('review.empty')} action={<RouterButtonLink href={`${PATHS.memberHome}/projeler`} variant="outline">{t('member.navProjects')}</RouterButtonLink>} />
        ) : null}
        <ul className={styles.queue}>
          {items.map((item) => (
            <li key={item.id} className={styles.item}>
              <p className={styles.itemTitle}>
                <Link to={`/panel/projeler/${item.project.id}/gorevler/${item.id}`} className={styles.link}>
                  {item.title}
                </Link>
              </p>
              <p className={styles.note}>
                {item.project.key} · {item.project.name} · {item.module.name}
              </p>
              <div className={styles.meta}>
                <AreaTag area={item.area} />
                <Badge tone={PRIORITY_TONE[item.priority]}>{t(PRIORITY_LABEL[item.priority])}</Badge>
              </div>
              <p className={styles.note}>
                {item.assignee ? t('review.by', { name: item.assignee.name }) : t('editor.unassigned')} ·{' '}
                {t('review.since', { when: formatDateTime(locale, item.statusChangedAt) })}
              </p>
              {item.acceptanceCriteria ? (
                <details className={styles.criteria}>
                  <summary>{t('tasks.criteria')}</summary>
                  <p dir="auto">{item.acceptanceCriteria}</p>
                </details>
              ) : null}
              {moves.buttons({ id: item.id, title: item.title, status: 'in_review', moves: item.moves })}
            </li>
          ))}
        </ul>
      </Panel>
      {moves.dialogs}
    </>
  );
}
