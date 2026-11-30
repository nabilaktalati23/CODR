import { useState } from 'react';
import { changeCompanyStatus, type Company, type CompanyStatus } from '../../../api';
import { Badge, type BadgeTone } from '../../../components/Badge';
import { Button } from '../../../components/Button';
import { Dialog } from '../../../components/Dialog';
import { FormField } from '../../../components/FormField';
import { Textarea } from '../../../components/Input';
import { useT, type MessageKey } from '../../../i18n';
import { Panel } from '../../ui/blocks';
import { describe, type Problem } from './problems';
import styles from './CompanyDetail.module.css';

export const STATUS_LABEL: Record<CompanyStatus, MessageKey> = { active: 'overview.active', frozen: 'overview.frozen', expired: 'overview.expired' };
export const STATUS_TONE: Record<CompanyStatus, BadgeTone> = { active: 'ok', frozen: 'info', expired: 'bad' };

const COPY: Record<CompanyStatus, { title: MessageKey; body: MessageKey; confirm: MessageKey }> = {
  frozen: { title: 'company.freezeTitle', body: 'company.freezeBody', confirm: 'company.confirmFreeze' },
  expired: { title: 'company.expireTitle', body: 'company.expireBody', confirm: 'company.confirmExpire' },
  active: { title: 'company.reactivateTitle', body: 'company.reactivateBody', confirm: 'company.confirmReactivate' },
};
const BUTTON: Record<CompanyStatus, MessageKey> = { frozen: 'company.freeze', expired: 'company.expire', active: 'company.reactivate' };
const REASON_MAX = 500;

/* Freeze / mark expired / reactivate. Freezing and expiring end every session of the company at once, so they sit behind a confirmation
   that asks for a reason (it goes to the audit log); reactivating only asks to confirm. */
export default function StatusPanel({ company, onChanged }: { company: Company; onChanged: (company: Company) => void }) {
  const { t } = useT();
  const [target, setTarget] = useState<CompanyStatus | null>(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);

  const others = (['active', 'frozen', 'expired'] as const).filter((s) => s !== company.status);
  const needsReason = target !== null && target !== 'active';

  const open = (next: CompanyStatus) => {
    setTarget(next);
    setReason('');
    setReasonError(false);
    setProblem(null);
    setDone(false);
  };
  const close = () => !pending && setTarget(null);

  async function confirm() {
    if (target === null || pending) return;
    if (needsReason && reason.trim() === '') return void setReasonError(true);
    setPending(true);
    setProblem(null);
    try {
      onChanged(await changeCompanyStatus(company.id, target, needsReason ? reason.trim() : undefined));
      setTarget(null);
      setDone(true);
    } catch (error) {
      setProblem(describe(error));
    } finally {
      setPending(false);
    }
  }

  const copy = target ? COPY[target] : null;
  return (
    <Panel title={t('company.statusTitle')} icon="swap">
      <p className={styles.line}>
        <span className={styles.label}>{t('company.statusNow')}</span> <Badge tone={STATUS_TONE[company.status]}>{t(STATUS_LABEL[company.status])}</Badge>
      </p>
      <div className={styles.actions}>
        {others.map((status) => (
          <Button key={status} variant="outline" onClick={() => open(status)}>
            {t(BUTTON[status])}
          </Button>
        ))}
      </div>
      <p role="status" className={styles.note}>
        {done ? t('company.statusUpdated') : ''}
      </p>

      <Dialog
        open={copy !== null}
        onClose={close}
        alert
        title={copy ? t(copy.title) : ''}
        description={copy ? t(copy.body) : undefined}
        footer={
          <>
            <Button variant="outline" onClick={close} data-autofocus>
              {t('company.cancel')}
            </Button>
            <Button onClick={confirm} loading={pending}>
              {pending ? t('company.working') : copy ? t(copy.confirm) : ''}
            </Button>
          </>
        }
      >
        <div role="alert" className={styles.alert} data-visible={problem ? 'true' : undefined}>
          {problem ? t(problem.key, problem.params) : null}
        </div>
        {needsReason ? (
          <FormField label={t('company.reasonLabel')} required hint={t('company.reasonHint')} error={reasonError ? t('auth.errors.required') : undefined}>
            <Textarea
              name="reason"
              rows={3}
              maxLength={REASON_MAX}
              value={reason}
              disabled={pending}
              onChange={(e) => {
                setReason(e.target.value);
                if (e.target.value.trim() !== '') setReasonError(false);
              }}
            />
          </FormField>
        ) : null}
      </Dialog>
    </Panel>
  );
}
