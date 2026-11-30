import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router';
import { activate, describeLink, HttpError } from '../../../api';
import { Button } from '../../../components/Button';
import { useT } from '../../../i18n';
import { useAuth } from '../../auth';
import { PATHS } from '../../paths';
import { useLinkToken } from '../../useLinkToken';
import { useRemote } from '../../useRemote';
import AccountFrame from './AccountFrame';
import NewPasswordForm from './NewPasswordForm';
import styles from './account.module.css';
import frame from '../PlatformLoginPage.module.css';

/* «/activate#token=…» — where the e-mailed activation (or member-invitation) link lands. The person sees who the account is for,
   chooses a password, and the account becomes active. Every kind of bad link (unknown, used, expired, wrong kind) looks the same. */
export default function ActivatePage() {
  const { t } = useT();
  const { token } = useLinkToken();
  const load = useCallback(() => (token ? describeLink(token) : Promise.reject(new HttpError(400, 'invalid_link', 'no usable token'))), [token]);
  const { state, reload } = useRemote(load);
  const [spent, setSpent] = useState(false); // the server said the link is no longer valid while the person was typing
  const auth = useAuth();
  const navigate = useNavigate();

  if (state.status === 'loading') {
    return (
      <AccountFrame title={t('account.activateTitle')}>
        <p role="status" className={styles.status}>
          {t('common.loading')}
        </p>
      </AccountFrame>
    );
  }
  if (state.status === 'failed' && state.http !== 400) {
    return (
      <AccountFrame title={t('account.activateTitle')}>
        <div role="alert" className={frame.alert} data-visible="true" style={{ marginTop: 'var(--space-4)' }}>
          <span>{t(state.message)}</span>
        </div>
        <div className={styles.actions}>
          <Button variant="outline" onClick={reload}>
            {t('overview.retry')}
          </Button>
        </div>
      </AccountFrame>
    );
  }
  if (state.status === 'failed' || spent || (state.status === 'ready' && state.data.purpose === 'password_reset')) {
    return (
      <AccountFrame title={t('account.invalidTitle')}>
        <p role="alert" className={styles.body}>
          {t('account.invalidActivate')}
        </p>
      </AccountFrame>
    );
  }
  if (state.status !== 'ready' || !token) return null;

  const info = state.data;
  return (
    <AccountFrame title={t('account.activateTitle')} lead={info.company ? t('account.activateLead', { name: info.name, company: info.company.name }) : t('account.activateLeadNoCompany', { name: info.name })}>
      <p className={styles.who}>
        <span className={styles.whoLabel}>{t('auth.email')}</span>
        <span className={styles.whoValue}>{info.email}</span>
      </p>
      <NewPasswordForm
        submitLabel="account.activateSubmit"
        busyLabel="account.activating"
        onInvalidLink={() => setSpent(true)}
        onSubmit={async (password) => {
          // The server signs the new member in: this page takes that session over and opens the workspace.
          auth.adopt(await activate(token, password));
          navigate(PATHS.memberHome, { replace: true });
        }}
      />
    </AccountFrame>
  );
}
