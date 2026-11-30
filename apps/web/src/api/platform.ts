import { request } from './http';
import type { AuditItem, Company, CompanyPatch, CompanyStatus, InvitationResult, NewCompanyInput, Overview } from './types';

/* The platform administrator's calls. Every one needs a signed-in platform administrator; the server refuses anyone else (403). */

export const getOverview = () => request<Overview>('GET', '/platform/overview');

export const listCompanies = async (): Promise<Company[]> => (await request<{ companies: Company[] }>('GET', '/platform/companies')).companies;

export const getCompany = async (id: string): Promise<Company> => (await request<{ company: Company }>('GET', `/platform/companies/${encodeURIComponent(id)}`)).company;

/** Creates the company with its first Owner/Admin and e-mails the activation link (the answer says whether the e-mail went out). */
export async function createCompany(input: NewCompanyInput): Promise<{ company: Company; invitation: InvitationResult }> {
  return request('POST', '/platform/companies', { body: input });
}

export const updateCompany = async (id: string, patch: CompanyPatch): Promise<Company> =>
  (await request<{ company: Company }>('PATCH', `/platform/companies/${encodeURIComponent(id)}`, { body: patch })).company;

/** Freezing or expiring needs a reason and ends every session of the company at once. */
export const changeCompanyStatus = async (id: string, status: CompanyStatus, reason?: string): Promise<Company> =>
  (await request<{ company: Company }>('POST', `/platform/companies/${encodeURIComponent(id)}/status`, { body: reason === undefined ? { status } : { status, reason } })).company;

export const resendInvitation = async (id: string): Promise<InvitationResult> =>
  (await request<{ invitation: InvitationResult }>('POST', `/platform/companies/${encodeURIComponent(id)}/resend-invitation`)).invitation;

export const listAudit = (params: { companyId?: string; action?: string; before?: string; limit?: number } = {}) =>
  request<{ items: AuditItem[]; nextBefore: string | null }>('GET', '/platform/audit', { query: params });
