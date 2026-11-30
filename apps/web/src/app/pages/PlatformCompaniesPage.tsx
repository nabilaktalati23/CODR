import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { listCompanies, type Company, type CompanyStatus } from '../../api';
import { Badge, type BadgeTone } from '../../components/Badge';
import { Button } from '../../components/Button';
import { FormField } from '../../components/FormField';
import { Input } from '../../components/Input';
import { Pagination } from '../../components/Pagination';
import { Select } from '../../components/Select';
import { Table } from '../../components/Table';
import { useT, type MessageKey } from '../../i18n';
import { formatDate, formatNumber } from '../../i18n/format';
import { PageHead, Panel } from '../ui/blocks';
import RouterButtonLink from '../ui/RouterButtonLink';
import { useRemote } from '../useRemote';
import { applyQuery, parseQuery, toParams, type CompaniesQuery, type SortKey } from './companiesQuery';
import styles from './PlatformCompaniesPage.module.css';

const STATUS_LABEL: Record<CompanyStatus, MessageKey> = { active: 'overview.active', frozen: 'overview.frozen', expired: 'overview.expired' };
const STATUS_TONE: Record<CompanyStatus, BadgeTone> = { active: 'ok', frozen: 'info', expired: 'bad' };
const COLUMNS: Array<{ key: SortKey; label: MessageKey }> = [
  { key: 'name', label: 'companies.colCompany' },
  { key: 'status', label: 'companies.colStatus' },
  { key: 'seats', label: 'companies.colSeats' },
  { key: 'end', label: 'companies.colEnd' },
];

/* «Şirketler»: every company the platform administrator may see, searchable, filterable by status, sortable by column and paged.
   The view lives in the address (see companiesQuery.ts); the data is loaded once and worked on here. */
export default function PlatformCompaniesPage() {
  const { t } = useT();
  const { state, reload } = useRemote(listCompanies);
  const [params, setParams] = useSearchParams();
  const query = parseQuery(params);

  useEffect(() => {
    document.title = `${t('companies.title')} — CODR`;
  }, [t]);

  const show = (next: Partial<CompaniesQuery>, resetPage = true) => setParams(toParams({ ...query, ...next, page: resetPage ? 1 : (next.page ?? query.page) }), { replace: true });

  return (
    <>
      <PageHead
        title={t('companies.title')}
        lead={t('companies.lead')}
        actions={
          <>
            <Button variant="outline" onClick={reload} disabled={state.status === 'loading'}>
              {t('overview.refresh')}
            </Button>
            <RouterButtonLink href="/platform/sirketler/yeni">{t('newCompany.cta')}</RouterButtonLink>
          </>
        }
      />

      {state.status === 'loading' ? (
        <p role="status" className={styles.muted}>
          {t('common.loading')}
        </p>
      ) : state.status === 'failed' ? (
        <div role="alert" className={styles.failure}>
          <p>
            {t('overview.loadFailed')} {t(state.message)}
          </p>
          <Button variant="outline" onClick={reload}>
            {t('overview.retry')}
          </Button>
        </div>
      ) : state.data.length === 0 ? (
        <Panel title={t('overview.emptyTitle')} icon="building">
          <p className={styles.muted}>{t('companies.emptyHint')}</p>
        </Panel>
      ) : (
        <List companies={state.data} query={query} show={show} />
      )}
    </>
  );
}

function List({ companies, query, show }: { companies: Company[]; query: CompaniesQuery; show: (next: Partial<CompaniesQuery>, resetPage?: boolean) => void }) {
  const { t, locale } = useT();
  const view = applyQuery(companies, query, locale);
  const filtering = query.q.trim() !== '' || query.status !== 'all';

  const sortBy = (key: SortKey) => show({ sort: key, dir: query.sort === key && query.dir === 'asc' ? 'desc' : 'asc' });

  return (
    <Panel title={t('companies.caption')} icon="building">
      <div className={styles.toolbar}>
        <SearchBox value={query.q} onCommit={(q) => show({ q })} />
        <FormField label={t('companies.status')}>
          <Select name="status" value={query.status} onChange={(e) => show({ status: e.target.value as CompaniesQuery['status'] })}>
            <option value="all">{t('companies.all')}</option>
            <option value="active">{t('overview.active')}</option>
            <option value="frozen">{t('overview.frozen')}</option>
            <option value="expired">{t('overview.expired')}</option>
          </Select>
        </FormField>
      </div>

      <p role="status" className={styles.count}>
        {view.total === 1 ? t('companies.countOne') : t('companies.count', { n: formatNumber(locale, view.total) })}
      </p>

      {view.total === 0 ? (
        <div className={styles.noMatch}>
          <h3 className={styles.noMatchTitle}>{t('companies.noMatchTitle')}</h3>
          <p className={styles.muted}>{t('companies.noMatchHint')}</p>
          {filtering ? (
            <div className={styles.clear}>
              <Button variant="outline" onClick={() => show({ q: '', status: 'all' })}>
                {t('companies.clear')}
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <>
          <Table caption={t('companies.caption')} hideCaption>
            <thead>
              <tr>
                {COLUMNS.slice(0, 1).map((column) => (
                  <SortHeader key={column.key} column={column} query={query} onSort={sortBy} />
                ))}
                <th scope="col">{t('companies.colOwner')}</th>
                {COLUMNS.slice(1).map((column) => (
                  <SortHeader key={column.key} column={column} query={query} onSort={sortBy} />
                ))}
              </tr>
            </thead>
            <tbody>
              {view.rows.map((company) => (
                <tr key={company.id}>
                  <th scope="row">
                    <Link to={`/platform/sirketler/${encodeURIComponent(company.id)}`} className={styles.rowLink}>
                      {company.name}
                    </Link>
                  </th>
                  <td>
                    {company.owner ? (
                      <>
                        <span className={styles.ownerName}>{company.owner.name}</span>
                        <span className={styles.ownerMail}>{company.owner.email}</span>
                        {company.owner.state === 'invited' ? <Badge tone="warn">{t('companies.ownerInvited')}</Badge> : null}
                        {company.owner.state === 'disabled' ? <Badge tone="neutral">{t('companies.ownerDisabled')}</Badge> : null}
                      </>
                    ) : (
                      <span className={styles.ownerMail}>{t('companies.noOwner')}</span>
                    )}
                  </td>
                  <td>
                    <Badge tone={STATUS_TONE[company.status]}>{t(STATUS_LABEL[company.status])}</Badge>
                  </td>
                  <td className={styles.number}>{t('overview.seatsOf', { used: formatNumber(locale, company.seatsUsed), capacity: formatNumber(locale, company.seatCap) })}</td>
                  <td>{formatDate(locale, company.subscriptionEnd)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <div className={styles.pages}>
            <Pagination page={view.page} pageCount={view.pageCount} onPageChange={(page) => show({ page }, false)} />
          </div>
        </>
      )}
    </Panel>
  );
}

/* The search box keeps its own text, so fast typing never loses a letter (the address updates a moment later, not on every key).
   The address wins only when it changes by something OTHER than this box's own last write (back button, «clear filters»). */
const SEARCH_DELAY_MS = 200;
function SearchBox({ value, onCommit }: { value: string; onCommit: (q: string) => void }) {
  const { t } = useT();
  const [text, setText] = useState(value);
  const [written, setWritten] = useState(value); // what this box last put in the address
  const [seen, setSeen] = useState(value); //       what the address held at the previous render
  if (value !== seen) {
    setSeen(value);
    if (value !== written) {
      setText(value);
      setWritten(value);
    }
  }

  useEffect(() => {
    if (text === written) return;
    const timer = window.setTimeout(() => {
      setWritten(text);
      onCommit(text);
    }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [text, written, onCommit]);

  return (
    <FormField label={t('companies.search')}>
      <Input type="search" name="q" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} />
    </FormField>
  );
}

/* A column header that sorts: a real button inside the <th>, whose state is announced through aria-sort. */
function SortHeader({ column, query, onSort }: { column: { key: SortKey; label: MessageKey }; query: CompaniesQuery; onSort: (key: SortKey) => void }) {
  const { t } = useT();
  const active = query.sort === column.key;
  return (
    <th scope="col" aria-sort={active ? (query.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className={styles.sort} onClick={() => onSort(column.key)}>
        {t(column.label)}
        <span aria-hidden="true" className={styles.arrow}>
          {active ? (query.dir === 'asc' ? '↑' : '↓') : '↕'}
        </span>
      </button>
    </th>
  );
}
