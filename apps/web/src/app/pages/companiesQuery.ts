import type { Company, CompanyStatus } from '../../api';
import { fold } from '../../components/Combobox/fold';

/* What the companies list shows is a function of the address (?q=&durum=&sirala=&yon=&sayfa=), so a reload, the back button and a copied
   link all give the same view. Everything coming from the address is untrusted: unknown values fall back to the defaults. */

export const SORT_KEYS = ['name', 'status', 'seats', 'end'] as const;
export type SortKey = (typeof SORT_KEYS)[number];
export type StatusFilter = CompanyStatus | 'all';
export const PAGE_SIZE = 10;

export type CompaniesQuery = { q: string; status: StatusFilter; sort: SortKey; dir: 'asc' | 'desc'; page: number };
export const DEFAULT_QUERY: CompaniesQuery = { q: '', status: 'all', sort: 'name', dir: 'asc', page: 1 };

const STATUSES: CompanyStatus[] = ['active', 'frozen', 'expired'];
const STATUS_RANK: Record<CompanyStatus, number> = { active: 0, frozen: 1, expired: 2 };

export function parseQuery(params: URLSearchParams): CompaniesQuery {
  const status = params.get('durum');
  const sort = params.get('sirala');
  const page = Number(params.get('sayfa'));
  return {
    q: (params.get('q') ?? '').slice(0, 100),
    status: STATUSES.includes(status as CompanyStatus) ? (status as CompanyStatus) : 'all',
    sort: SORT_KEYS.includes(sort as SortKey) ? (sort as SortKey) : 'name',
    dir: params.get('yon') === 'desc' ? 'desc' : 'asc',
    page: Number.isInteger(page) && page >= 1 ? page : 1,
  };
}

/** The shortest address for a query: defaults are left out. */
export function toParams(query: CompaniesQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.q.trim() !== '') params.set('q', query.q);
  if (query.status !== 'all') params.set('durum', query.status);
  if (query.sort !== DEFAULT_QUERY.sort) params.set('sirala', query.sort);
  if (query.dir !== DEFAULT_QUERY.dir) params.set('yon', query.dir);
  if (query.page > 1) params.set('sayfa', String(query.page));
  return params;
}

const matches = (company: Company, needle: string): boolean =>
  needle === '' || [company.name, company.owner?.name ?? '', company.owner?.email ?? ''].some((text) => fold(text).includes(needle));

function compare(a: Company, b: Company, sort: SortKey, locale: string): number {
  switch (sort) {
    case 'status':
      return STATUS_RANK[a.status] - STATUS_RANK[b.status];
    case 'seats':
      return a.seatsUsed - b.seatsUsed || a.seatCap - b.seatCap;
    case 'end':
      return a.subscriptionEnd < b.subscriptionEnd ? -1 : a.subscriptionEnd > b.subscriptionEnd ? 1 : 0;
    default:
      return a.name.localeCompare(b.name, locale);
  }
}

export type CompaniesView = { rows: Company[]; total: number; pageCount: number; page: number };

/** Filter → sort (ties broken by name, so the order is stable and predictable) → one page. A page past the end is moved to the last one. */
export function applyQuery(companies: Company[], query: CompaniesQuery, locale: string): CompaniesView {
  const needle = fold(query.q.trim());
  const filtered = companies.filter((c) => (query.status === 'all' || c.status === query.status) && matches(c, needle));
  const sign = query.dir === 'asc' ? 1 : -1;
  const sorted = [...filtered].sort((a, b) => sign * compare(a, b, query.sort, locale) || a.name.localeCompare(b.name, locale) || a.id.localeCompare(b.id));
  const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const page = Math.min(query.page, pageCount);
  return { rows: sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), total: sorted.length, pageCount, page };
}
