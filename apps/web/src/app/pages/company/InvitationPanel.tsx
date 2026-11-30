import { useState } from 'react';
import { resendInvitation, type Company } from '../../../api';
import { Badge } from '../../../components/Badge';
import { Button } from '../../../components/Button';
import { useT, type MessageKey } from '../../../i18n';
import { Panel } from '../../ui/blocks';
import { describe, type Problem } from './problems';
import styles from './CompanyDetail.module.css';

/* The owner's one-time activation link. Resending is only offered while the owner has not activated; the link itself is never shown
   here (it exists only in the e-mail). */
export default function InvitationPanel({ company }: { company: Company }) {
  const { t } = useT();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ key: MessageKey; params?: Record<string, string> } | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const owner = company.owner;

  async function resend() {
    if (pending) return;
    setPending(true);
    setProblem(null);
    setResult(null);
    try {
      const invitation = await resendInvitation(company.id);
      setResult(invitation.delivered ? { key: 'company.inviteSent', params: { email: invitation.sentTo } } : { key: 'company.inviteNotDelivered' });
    } catch (error) {
      setProblem(describe(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <Panel title={t('company.inviteTitle')} icon="mail">
      {owner === null ? (
        <p className={styles.muted}>{t('company.noOwner')}</p>
      ) : owner.state === 'invited' ? (
        <>
          <p className={styles.line}>
            <Badge tone="warn">{t('companies.ownerInvited')}</Badge> {t('company.invitePending')}
          </p>
          <div className={styles.actions}>
            <Button variant="outline" onClick={resend} loading={pending}>
              {pending ? t('company.sending') : t('company.resend')}
            </Button>
          </div>
          <div role="alert" className={styles.alert} data-visible={problem ? 'true' : undefined}>
            {problem ? t(problem.key, problem.params) : null}
          </div>
          <p role="status" className={styles.note}>
            {result ? t(result.key, result.params) : ''}
          </p>
        </>
      ) : (
        <p className={styles.muted}>{owner.state === 'active' ? t('company.inviteActive') : t('company.inviteDisabled')}</p>
      )}
    </Panel>
  );
}
