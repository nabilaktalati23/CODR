import { useEffect, useState } from 'react';
import { HttpError, getOverview, type Overview } from '../../api';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { Donut } from '../../components/Donut';
import { Progress } from '../../components/Progress';
import { useT, type MessageKey } from '../../i18n';
import { formatDate, formatNumber } from '../../i18n/format';
import { PageHead, Panel, StatCard } from '../ui/blocks';
import styles from './PlatformOverviewPage.module.css';

type Outcome = { attempt: number; data: Overview } | { attempt: number; failure: MessageKey };

const failureOf = (error: unknown): MessageKey =>
  error instanceof HttpError && (error.isNetwork || (error.code === 'unexpected_response' && error.status >= 500)) ? 'auth.errors.network' : 'auth.errors.generic';

/* «Genel Bakış»: the platform administrator's first screen. All figures come from GET /platform/overview (computed by the server from
   the companies this administrator may see). Nothing is calculated here except shares for the charts. */
export default function PlatformOverviewPage() {
  const { t } = useT();
  const [attempt, setAttempt] = useState(0);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  useEffect(() => {
    document.title = `${t('overview.title')} — CODR`;
  }, [t]);

  useEffect(() => {
    let alive = true;
    getOverview().then(
      (data) => alive && setOutcome({ attempt, data }),
      (error) => alive && setOutcome({ attempt, failure: failureOf(error) }),
    );
    return () => {
      alive = false;
    };
  }, [attempt]);

  const current = outcome && outcome.attempt === attempt ? outcome : null; // an older answer is never shown as the new one
  const refresh = () => setAttempt((n) => n + 1);

  return (
    <>
      <PageHead
        title={t('overview.title')}
        lead={t('overview.lead')}
        actions={
          <Button variant="outline" onClick={refresh} disabled={current === null}>
            {t('overview.refresh')}
          </Button>
        }
      />

      {current === null ? (
        <p role="status" className={styles.status}>
          {t('common.loading')}
        </p>
      ) : 'failure' in current ? (
        <div role="alert" className={styles.failure}>
          <p>
            {t('overview.loadFailed')} {t(current.failure)}
          </p>
          <Button variant="outline" onClick={refresh}>
            {t('overview.retry')}
          </Button>
        </div>
      ) : current.data.companies.total === 0 ? (
        <Panel title={t('overview.emptyTitle')} icon="building">
          <p className={styles.muted}>{t('overview.emptyHint')}</p>
        </Panel>
      ) : (
        <Figures data={current.data} />
      )}
    </>
  );
}

function Figures({ data }: { data: Overview }) {
  const { t, locale } = useT();
  const { companies, seats, ownersNotActivated, endingSoon } = data;
  const num = (n: number) => formatNumber(locale, n);

  return (
    <div className={styles.grid}>
      <StatCard label={t('overview.companies')} value={num(companies.total)} note={`${t('overview.active')}: ${num(companies.active)}`} />

      <StatCard label={t('overview.seats')} value={num(seats.used)} unit={`/ ${num(seats.capacity)}`}>
        <Progress value={seats.used} max={seats.capacity} aria-label={t('overview.seatsFill')} />
      </StatCard>

      <StatCard label={t('overview.notActivated')} value={num(ownersNotActivated)}>
        <Badge tone={ownersNotActivated > 0 ? 'warn' : 'ok'}>{ownersNotActivated > 0 ? t('overview.attention') : t('overview.notActivatedNone')}</Badge>
      </StatCard>

      <div className={styles.status3}>
        <Panel title={t('overview.statusTitle')} icon="pie">
          <Donut
            title={t('overview.byStatus')}
            segments={[
              { id: 'active', label: t('overview.active'), value: companies.active, tone: 'ok' },
              { id: 'frozen', label: t('overview.frozen'), value: companies.frozen, tone: 'info' },
              { id: 'expired', label: t('overview.expired'), value: companies.expired, tone: 'bad' },
            ]}
          />
        </Panel>
      </div>

      <div className={styles.ending}>
        <Panel title={t('overview.endingTitle')} icon="clock">
          {endingSoon.length === 0 ? (
            <p className={styles.muted}>{t('overview.endingEmpty')}</p>
          ) : (
            <ul className={styles.list}>
              {endingSoon.map((company) => (
                <li key={company.id} className={styles.row}>
                  <span className={styles.name}>{company.name}</span>
                  <span className={styles.date}>{formatDate(locale, company.subscriptionEnd)}</span>
                  <Badge tone={company.daysLeft <= 7 ? 'bad' : 'warn'}>
                    {company.daysLeft === 0 ? t('overview.endsToday') : company.daysLeft === 1 ? t('overview.daysLeftOne') : t('overview.daysLeft', { n: num(company.daysLeft) })}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
