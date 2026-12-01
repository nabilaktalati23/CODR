import { ConfigError, loadConfig } from '../config.js';
import { loadLocalEnv } from '../localEnv.js';
import { createGmailApiMailer, MailDeliveryError } from '../mail/provider.js';

/* `npm run mail:check` — do the Gmail API settings in the environment work? It reads the same variables as the server (a local .env file, or the platform's own variables, for
   example `railway run npm run mail:check`), asks Google for an access token with the refresh token and stops: nothing is sent. A refused client ID, secret or refresh token (for
   example one that expired or was revoked) shows here.
   `npm run mail:check -- --send-to=you@example.com` also sends ONE plain test message (no link, no personal data) to that address; «accepted» means Gmail took it, not that it arrived.
   Nothing here prints the client ID, the secret, a token or Google's own wording; a failure is the same fixed sentence the server's log gets. The database is never touched. */

async function main(): Promise<number> {
  loadLocalEnv();
  const sendTo = process.argv.slice(2).find((argument) => argument.startsWith('--send-to='))?.slice('--send-to='.length);
  let config;
  try {
    // The check does not use the database; a placeholder keeps the shared validation from asking for one.
    config = loadConfig({ DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:5432/unused', ...process.env });
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(`${error.message}\n`);
      return 1;
    }
    throw error;
  }
  if (!config.mailEnabled) {
    process.stdout.write('MAIL_ENABLED=false: e-mail is switched off, there is nothing to check.\n');
    return 0;
  }
  if (config.googleOAuth === undefined) {
    process.stderr.write('MAIL_PROVIDER is not gmail-api (or the GOOGLE_* settings are missing): this check is for the Gmail API only.\n');
    return 1;
  }
  const mailer = createGmailApiMailer({ ...config.googleOAuth, from: config.mailFrom });
  try {
    await mailer.verify();
    process.stdout.write('Gmail API sign-in OK: Google accepted the client and the refresh token.\n');
    if (sendTo !== undefined) {
      await mailer.send({ to: sendTo, subject: 'CODR e-mail test', text: 'This is a test message from CODR. If you can read it, the Gmail API settings work. No action is needed.' });
      process.stdout.write('Test message accepted by Gmail.\n');
    }
    return 0;
  } catch (error) {
    process.stderr.write(`${error instanceof MailDeliveryError ? error.message : 'the check failed'}\n`);
    return 1;
  }
}

main().then(
  (code) => process.exit(code),
  () => {
    process.stderr.write('the check failed\n');
    process.exit(1);
  },
);
