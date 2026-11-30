import { request } from './http';
import type { InvitationResult, InviteMemberInput, Member, MemberList } from './types';

/* The people of the signed-in person's own company (apps/api/src/members). Everyone in the company may read the list; inviting,
   resending and disabling are for the Owner/Admin — the server checks that, hiding a button is only courtesy. */

export const listMembers = () => request<MemberList>('GET', '/members');

/** Creates the member and e-mails the one-time link. `delivered: false` = the person exists but the mail could not be sent. */
export const inviteMember = (input: InviteMemberInput) => request<{ member: Member; invitation: InvitationResult }>('POST', '/members', { body: input });

export const resendMemberInvitation = async (id: string): Promise<InvitationResult> => (await request<{ invitation: InvitationResult }>('POST', `/members/${encodeURIComponent(id)}/resend-invitation`)).invitation;

/** Frees the seat and ends the person's sessions at once. The Owner/Admin cannot be disabled. */
export const disableMember = async (id: string): Promise<Member> => (await request<{ member: Member }>('POST', `/members/${encodeURIComponent(id)}/disable`)).member;

/** Takes a seat again (refused when the company is full). */
export const enableMember = async (id: string): Promise<Member> => (await request<{ member: Member }>('POST', `/members/${encodeURIComponent(id)}/enable`)).member;
