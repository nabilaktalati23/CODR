import type { AuditItem } from '../../api';
import type { MessageKey } from '../../i18n';

/* What the audit log says in words. The server stores a stable event code and a small JSON «details»; the page never shows either raw. */

export const AUDIT_ACTIONS = [
  'company.created',
  'company.updated',
  'company.status_changed',
  'member.invited',
  'member.disabled',
  'member.enabled',
  'invitation.sent',
  'invitation.delivery_failed',
  'auth.login',
  'auth.login_failed',
  'auth.login_blocked',
  'auth.logout',
  'auth.activated',
  'auth.password_reset_requested',
  'auth.password_reset',
  'auth.password_changed',
  'deny',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export const ACTION_LABEL: Record<AuditAction, MessageKey> = {
  'company.created': 'audit.actCompanyCreated',
  'company.updated': 'audit.actCompanyUpdated',
  'company.status_changed': 'audit.actCompanyStatus',
  'member.invited': 'audit.actMemberInvited',
  'member.disabled': 'audit.actMemberDisabled',
  'member.enabled': 'audit.actMemberEnabled',
  'invitation.sent': 'audit.actInvitationSent',
  'invitation.delivery_failed': 'audit.actInvitationFailed',
  'auth.login': 'audit.actLogin',
  'auth.login_failed': 'audit.actLoginFailed',
  'auth.login_blocked': 'audit.actLoginBlocked',
  'auth.logout': 'audit.actLogout',
  'auth.activated': 'audit.actActivated',
  'auth.password_reset_requested': 'audit.actResetRequested',
  'auth.password_reset': 'audit.actReset',
  'auth.password_changed': 'audit.actPasswordChanged',
  deny: 'audit.actDeny',
};

export const isAuditAction = (value: unknown): value is AuditAction => typeof value === 'string' && (AUDIT_ACTIONS as readonly string[]).includes(value);

const FIELD_LABEL: Record<string, MessageKey> = {
  name: 'company.name',
  seatCap: 'company.seatCap',
  language: 'company.language',
  subscriptionStart: 'company.start',
  subscriptionEnd: 'company.end',
};
const STATUS_LABEL: Record<string, MessageKey> = { active: 'overview.active', frozen: 'overview.frozen', expired: 'overview.expired' };
const BLOCKED_LABEL: Record<string, MessageKey> = { company_frozen: 'audit.blockedFrozen', company_expired: 'audit.blockedExpired', company_missing: 'audit.blockedMissing' };
const AREA_LABEL: Record<string, MessageKey> = { platform: 'audit.areaPlatform', member: 'audit.areaMember' };

export const ACTOR_LABEL: Record<string, MessageKey> = { platform_admin: 'audit.actorPlatform', user: 'audit.actorUser', system: 'audit.actorSystem' };

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;
const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** The «details» column: a short phrase, or an empty string when the event has nothing more to say. A malformed detail never throws. */
export function detailText(item: Pick<AuditItem, 'action' | 'details'>, t: Translate): string {
  const d = record(item.details);
  switch (item.action) {
    case 'company.updated': {
      const changed = Array.isArray(d.changed) ? d.changed.map((f) => (typeof f === 'string' && FIELD_LABEL[f] ? t(FIELD_LABEL[f]) : String(f))) : [];
      return changed.join(', ');
    }
    case 'company.status_changed': {
      const label = (s: unknown) => (typeof s === 'string' && STATUS_LABEL[s] ? t(STATUS_LABEL[s]) : String(s ?? ''));
      const text = `${label(d.from)} → ${label(d.to)}`;
      return typeof d.reason === 'string' && d.reason !== '' ? `${text} — ${d.reason}` : text;
    }
    case 'auth.login':
    case 'auth.login_failed':
      return typeof d.area === 'string' && AREA_LABEL[d.area] ? t(AREA_LABEL[d.area]!) : '';
    case 'auth.login_blocked':
      return typeof d.reason === 'string' && BLOCKED_LABEL[d.reason] ? t(BLOCKED_LABEL[d.reason]!) : '';
    default:
      return '';
  }
}
