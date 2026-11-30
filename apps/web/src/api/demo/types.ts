/* DEMO LAYER (F5), kept for state-screen work and tests; the app talks to the real server through ../index.ts. Data shapes of the Platform Admin area. They describe what the REAL backend will return later (Phase 6); the Demo fixtures behind
   them are fictional. There is NO password field anywhere: accounts are activated from a one-time link (decision D-08 / D-12). */

export type CompanyStatus = 'active' | 'frozen' | 'expired';
export type OwnerState = 'invited' | 'active';

/** The first Owner/Admin of a company. */
export type CompanyOwner = {
  name: string;
  email: string;
  state: OwnerState;
};

export type Company = {
  id: string;
  name: string;
  status: CompanyStatus;
  /** ISO dates, yyyy-mm-dd. Tracked by hand by the Platform Admin (no online payment in the MVP). */
  subscriptionStart: string;
  subscriptionEnd: string;
  /** Allowed members, 1…MAX_SEATS. */
  seatCap: number;
  seatsUsed: number;
  owner: CompanyOwner;
  language: 'tr' | 'en' | 'ar';
  createdAt: string;
};

export const MAX_SEATS = 15; // product rule: a small agency has at most 15 employees

export type NewCompanyInput = {
  name: string;
  ownerName: string;
  ownerEmail: string;
  seatCap: number;
  subscriptionStart: string;
  subscriptionEnd: string;
  language: Company['language'];
};

/** What «sending the invitation» produced. In the Demo nothing is e-mailed: `simulated` is always true. */
export type InvitationReceipt = {
  sentTo: string;
  expiresAt: string;
  simulated: true;
};

export type CreateCompanyResult = {
  company: Company;
  invitation: InvitationReceipt;
};
