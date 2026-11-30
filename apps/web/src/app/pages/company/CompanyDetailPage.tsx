import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { getCompany, type Company } from '../../../api';
import { Badge } from '../../../components/Badge';
import { Button } from '../../../components/Button';
import { useT } from '../../../i18n';
import { formatDate, formatDateTime, formatNumber } from '../../../i18n/format';
import { PATHS } from '../../paths';
import Icon from '../../ui/Icon';
import { PageHead, Panel } from '../../ui/blocks';
import { useRemote } from '../../useRemote';
import ActivityList from './ActivityList';
import EditCompanyForm from './EditCompanyForm';
import InvitationPanel from './InvitationPanel';
import StatusPanel, { STATUS_LABEL, STATUS_TONE } from './StatusPanel';
import styles from './CompanyDetail.module.css';

const LIST = `${PATHS.platformHome}/sirketler`;

/* One company: its summary, and the operations the platform administrator has on it (edit, status, owner invitation), with the
   company's own history. The company is loaded from the server; every operation answers with the company as it is NOW, which replaces
   what is shown without another request. */
export default function CompanyDetailPage() {
  const { t, locale } = useT();
  const { id = '' } = useParams();
  const load = useCallback(() => getCompany(id), [id]);
  const { state, reload } = useRemote(load);
  const [local, setLocal] = useState<{ base: Company; value: Company } | null>(null);
  const [version, setVersion] = useState(0);

  const loaded = state.status === 'ready' ? state.data : null;
  const company = loaded && local && local.base === loaded ? local.value : loaded;
  const apply = (next: Company) => {
    if (loaded) setLocal({ base: loaded, value: next });
    setVersion((v) => v + 1);
  };

  useEffect(() => {
    document.title = `${company?.name ?? t('companies.title')} — CODR`;
  }, [company?.name, t]);

  const back = (
    <Link to={LIST} className={styles.back}>
      <Icon name="back" size={16} /> {t('company.back')}
    </Link>
  );

  if (state.status === 'loading') {
    return (
      <>
        {back}
        <p role="status" className={styles.muted}>
          {t('common.loading')}
        </p>
      </>
    );
  }
  if (state.status === 'failed') {
    return (
      <>
        {back}
        {state.http === 404 ? (
          <>
            <h1 className={styles.title}>{t('company.notFoundTitle')}</h1>
            <p className={styles.muted}>{t('company.notFoundHint')}</p>
          </>
        ) : (
          <div role="alert" className={styles.failure}>
            <p>
              {t('overview.loadFailed')} {t(state.message)}
            </p>
            <Button variant="outline" onClick={reload}>
              {t('overview.retry')}
            </Button>
          </div>
        )}
      </>
    );
  }
  if (!company) return null;

  const owner = company.owner;
  return (
    <>
      {back}
      <PageHead title={company.name} badge={<Badge tone={STATUS_TONE[company.status]}>{t(STATUS_LABEL[company.status])}</Badge>} />

      <div className={styles.grid}>
        <div className={styles.span2}>
          <Panel title={t('company.summary')} icon="building">
            <dl className={styles.facts}>
              <div>
                <dt>{t('company.owner')}</dt>
                <dd>
                  {owner ? (
                    <>
                      {owner.name}
                      <span className={styles.sub}>{owner.email}</span>
                    </>
                  ) : (
                    t('company.noOwner')
                  )}
                </dd>
              </div>
              <div>
                <dt>{t('company.seats')}</dt>
                <dd>{t('overview.seatsOf', { used: formatNumber(locale, company.seatsUsed), capacity: formatNumber(locale, company.seatCap) })}</dd>
              </div>
              <div>
                <dt>{t('company.period')}</dt>
                <dd>{t('company.periodValue', { start: formatDate(locale, company.subscriptionStart), end: formatDate(locale, company.subscriptionEnd) })}</dd>
              </div>
              <div>
                <dt>{t('company.language')}</dt>
                <dd>{t(`lang.${company.language}`)}</dd>
              </div>
              <div>
                <dt>{t('company.created')}</dt>
                <dd>{formatDateTime(locale, company.createdAt)}</dd>
              </div>
              {company.statusChangedAt ? (
                <div>
                  <dt>{t('company.statusChanged')}</dt>
                  <dd>
                    {formatDateTime(locale, company.statusChangedAt)}
                    {company.statusReason ? (
                      <span className={styles.sub}>
                        {t('company.reason')}: {company.statusReason}
                      </span>
                    ) : null}
                  </dd>
                </div>
              ) : null}
            </dl>
          </Panel>
        </div>
        <StatusPanel company={company} onChanged={apply} />
        <InvitationPanel company={company} />
        <EditCompanyForm key={`${company.id}`} company={company} onSaved={apply} />
        <ActivityList companyId={company.id} version={version} />
      </div>
    </>
  );
}
