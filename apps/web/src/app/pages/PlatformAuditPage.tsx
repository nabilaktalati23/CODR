import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { listAudit, listCompanies, type AuditItem, type Company } from '../../api';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { FormField } from '../../components/FormField';
import { Select } from '../../components/Select';
import { Table } from '../../components/Table';
import { useT, type MessageKey } from '../../i18n';
import { formatDateTime, formatNumber } from '../../i18n/format';
import { PageHead, Panel } from '../ui/blocks';
import { failureMessage, useRemote } from '../useRemote';
import { ACTION_LABEL, ACTOR_LABEL, AUDIT_ACTIONS, detailText, isAuditAction, type AuditAction } from './auditText';
import styles from './PlatformAuditPage.module.css';

const PAGE = 50;
const COMPANY_ID = /^[A-Za-z0-9_-]{1,64}$/; // only keeps junk out of the address; the server decides whether it is a real company id

type Filters = { action: AuditAction | 'all'; company: string };

/** The filters live in the address (?islem=&sirket=); anything unknown falls back to «all». */
export function parseFilters(params: URLSearchParams): Filters {
  const action = params.get('islem');
  const company = params.get('sirket') ?? '';
  return { action: isAuditAction(action) ? action : 'all', company: COMPANY_ID.test(company) ? company : '' };
}

/* «Denetim Kaydı»: the permanent record of what was done on the platform, newest first, 50 at a time (the server pages by a cursor,
   so a new event arriving never shifts or repeats a row). Filter by event kind and by company. */
export default function PlatformAuditPage() {
  const { t } = useT();
  const [params, setParams] = useSearchParams();
  const filters = parseFilters(params);
  const companies = useRemote(listCompanies); // names for the filter and the table; the page still works (with ids hidden) if this fails
  const [version, setVersion] = useState(0);

  useEffect(() => {
    document.title = `${t('audit.title')} — CODR`;
  }, [t]);

  const show = (next: Partial<Filters>) => {
    const merged = { ...filters, ...next };
    const out = new URLSearchParams();
    if (merged.action !== 'all') out.set('islem', merged.action);
    if (merged.company !== '') out.set('sirket', merged.company);
    setParams(out, { replace: true });
  };
  const list: Company[] = companies.state.status === 'ready' ? companies.state.data : [];
  const filtering = filters.action !== 'all' || filters.company !== '';

  return (
    <>
      <PageHead
        title={t('audit.title')}
        lead={t('audit.lead')}
        actions={
          <Button variant="outline" onClick={() => setVersion((v) => v + 1)}>
            {t('overview.refresh')}
          </Button>
        }
      />
      <Panel title={t('audit.caption')} icon="file">
        <div className={styles.toolbar}>
          <FormField label={t('audit.filterAction')}>
            <Select name="action" value={filters.action} onChange={(e) => show({ action: e.target.value as Filters['action'] })}>
              <option value="all">{t('audit.all')}</option>
              {AUDIT_ACTIONS.map((action) => (
                <option key={action} value={action}>
                  {t(ACTION_LABEL[action])}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label={t('audit.filterCompany')}>
            <Select name="company" value={filters.company} onChange={(e) => show({ company: e.target.value })}>
              <option value="">{t('audit.allCompanies')}</option>
              {list.map((company) => (
                <option key={company.id} value={company.id}>
                  {company.name}
                </option>
              ))}
              {filters.company !== '' && !list.some((c) => c.id === filters.company) ? <option value={filters.company}>{t('audit.unknownCompany')}</option> : null}
            </Select>
          </FormField>
        </div>
        <Results key={`${filters.action}|${filters.company}|${version}`} filters={filters} companies={list} filtering={filtering} onClear={() => show({ action: 'all', company: '' })} />
      </Panel>
    </>
  );
}

function Results({ filters, companies, filtering, onClear }: { filters: Filters; companies: Company[]; filtering: boolean; onClear: () => void }) {
  const { t, locale } = useT();
  const load = useCallback(() => listAudit({ ...(filters.action !== 'all' ? { action: filters.action } : {}), ...(filters.company !== '' ? { companyId: filters.company } : {}), limit: PAGE }), [filters.action, filters.company]);
  const { state, reload } = useRemote(load);
  const [more, setMore] = useState<{ base: unknown; items: AuditItem[]; next: string | null } | null>(null);
  const [moreState, setMoreState] = useState<'idle' | 'loading' | MessageKey>('idle'); // a message key = the last «show more» failed

  if (state.status === 'loading') {
    return (
      <p role="status" className={styles.muted}>
        {t('common.loading')}
      </p>
    );
  }
  if (state.status === 'failed') {
    return (
      <div role="alert" className={styles.failure}>
        <p>
          {t('overview.loadFailed')} {t(state.message)}
        </p>
        <Button variant="outline" onClick={reload}>
          {t('overview.retry')}
        </Button>
      </div>
    );
  }

  const first = state.data;
  const extra = more && more.base === first ? more : null; // pages loaded on top of an older answer are never mixed in
  const items = [...first.items, ...(extra?.items ?? [])];
  const next = extra ? extra.next : first.nextBefore;
  const names = new Map(companies.map((c) => [c.id, c.name]));

  async function loadMore() {
    if (!next || moreState === 'loading') return;
    setMoreState('loading');
    try {
      const page = await listAudit({ ...(filters.action !== 'all' ? { action: filters.action } : {}), ...(filters.company !== '' ? { companyId: filters.company } : {}), before: next, limit: PAGE });
      setMore({ base: first, items: [...(extra?.items ?? []), ...page.items], next: page.nextBefore });
      setMoreState('idle');
    } catch (error) {
      setMoreState(failureMessage(error));
    }
  }

  if (items.length === 0) {
    return (
      <div className={styles.empty}>
        <p className={styles.muted}>{filtering ? t('audit.empty') : t('audit.emptyAll')}</p>
        {filtering ? (
          <Button variant="outline" onClick={onClear}>
            {t('audit.clear')}
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <>
      <p role="status" className={styles.count}>
        {t('audit.count', { n: formatNumber(locale, items.length) })}
      </p>
      <Table caption={t('audit.caption')} hideCaption>
        <thead>
          <tr>
            <th scope="col">{t('audit.colTime')}</th>
            <th scope="col">{t('audit.colAction')}</th>
            <th scope="col">{t('audit.colActor')}</th>
            <th scope="col">{t('audit.colCompany')}</th>
            <th scope="col">{t('audit.colDetails')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const action = isAuditAction(item.action) ? t(ACTION_LABEL[item.action]) : item.action;
            const detail = detailText(item, t);
            const companyName = item.companyId ? names.get(item.companyId) : undefined;
            return (
              <tr key={item.id}>
                <td className={styles.time}>
                  <time dateTime={item.at}>{formatDateTime(locale, item.at)}</time>
                </td>
                <th scope="row" className={styles.action}>
                  {action}
                </th>
                <td>{ACTOR_LABEL[item.actorKind] ? <Badge tone={item.actorKind === 'platform_admin' ? 'info' : 'neutral'}>{t(ACTOR_LABEL[item.actorKind]!)}</Badge> : item.actorKind}</td>
                <td>
                  {item.companyId ? (
                    companyName ? (
                      <Link to={`/platform/sirketler/${encodeURIComponent(item.companyId)}`} className={styles.link}>
                        {companyName}
                      </Link>
                    ) : (
                      <span className={styles.muted}>{t('audit.unknownCompany')}</span>
                    )
                  ) : (
                    <span className={styles.muted}>{t('audit.noCompany')}</span>
                  )}
                </td>
                <td className={styles.detail}>{detail}</td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      {next ? (
        <div className={styles.more}>
          <Button variant="outline" onClick={loadMore} loading={moreState === 'loading'}>
            {moreState === 'loading' ? t('audit.loadingMore') : t('audit.loadMore')}
          </Button>
          <p role="alert" className={styles.moreError}>
            {moreState !== 'idle' && moreState !== 'loading' ? t(moreState) : ''}
          </p>
        </div>
      ) : null}
    </>
  );
}
