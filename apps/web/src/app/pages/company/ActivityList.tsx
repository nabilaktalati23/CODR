import { useCallback } from 'react';
import { listAudit, type AuditItem } from '../../../api';
import { Button } from '../../../components/Button';
import { useT, type MessageKey } from '../../../i18n';
import { formatDateTime } from '../../../i18n/format';
import { Panel } from '../../ui/blocks';
import { useRemote } from '../../useRemote';
import styles from './CompanyDetail.module.css';

const ACTIONS = ['company.created', 'company.updated', 'company.status_changed'] as const;
const SHOWN = 10;

const FIELD_LABEL: Record<string, MessageKey> = {
  name: 'company.name',
  seatCap: 'company.seatCap',
  language: 'company.language',
  subscriptionStart: 'company.start',
  subscriptionEnd: 'company.end',
};
const STATUS_LABEL: Record<string, MessageKey> = { active: 'overview.active', frozen: 'overview.frozen', expired: 'overview.expired' };

const asRecord = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});

/* The company's own history: what the platform administrator did to it (created, edited, status changed). Sign-in events of its users
   are not listed here. One request per kind of event, so a busy sign-in history can never push these out. */
export default function ActivityList({ companyId, version }: { companyId: string; version: number }) {
  const { t, locale } = useT();
  // `version` changes after every operation, which gives the loader a new identity and so reloads the list
  const load = useCallback(async () => {
    void version;
    const pages = await Promise.all(ACTIONS.map((action) => listAudit({ companyId, action, limit: SHOWN })));
    return pages
      .flatMap((page) => page.items)
      .sort((a, b) => (a.at === b.at ? Number(BigInt(b.id) - BigInt(a.id)) : a.at < b.at ? 1 : -1))
      .slice(0, SHOWN);
  }, [companyId, version]);
  const { state, reload } = useRemote(load);

  const describeItem = (item: AuditItem): string => {
    const details = asRecord(item.details);
    if (item.action === 'company.created') return t('company.actCreated');
    if (item.action === 'company.updated') {
      const changed = Array.isArray(details.changed) ? details.changed.map((f) => (typeof f === 'string' && FIELD_LABEL[f] ? t(FIELD_LABEL[f]) : String(f))) : [];
      return t('company.actUpdated', { fields: changed.join(', ') });
    }
    const label = (s: unknown) => (typeof s === 'string' && STATUS_LABEL[s] ? t(STATUS_LABEL[s]) : String(s ?? ''));
    const text = t('company.actStatus', { from: label(details.from), to: label(details.to) });
    return typeof details.reason === 'string' && details.reason !== '' ? t('company.actWithReason', { text, reason: details.reason }) : text;
  };

  return (
    <Panel title={t('company.activityTitle')} icon="clock">
      {state.status === 'loading' ? (
        <p role="status" className={styles.muted}>
          {t('common.loading')}
        </p>
      ) : state.status === 'failed' ? (
        <div role="alert" className={styles.failure}>
          <p>{t(state.message)}</p>
          <Button variant="outline" onClick={reload}>
            {t('overview.retry')}
          </Button>
        </div>
      ) : state.data.length === 0 ? (
        <p className={styles.muted}>{t('company.activityEmpty')}</p>
      ) : (
        <ol className={styles.timeline}>
          {state.data.map((item) => (
            <li key={item.id}>
              <time dateTime={item.at} className={styles.when}>
                {formatDateTime(locale, item.at)}
              </time>
              <span>{describeItem(item)}</span>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}
