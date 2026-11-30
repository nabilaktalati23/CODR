import { Client } from 'pg';
import { checkPasswordPolicy, hashPassword } from '../auth/password.js';
import { isEmailUnavailable } from '../db/errors.js';
import { editLine } from './lineEditor.js';

/* Creates a PLATFORM ADMINISTRATOR (the owner of the whole platform; outside every company). There is no sign-up page for this:
   it is done once, on the server, by whoever controls it.

     npm run admin:create -- --email you@example.com --name "Your Name"
        → asks for the password in the terminal (hidden, typed twice)
     … | npm run admin:create -- --email … --name … --password-stdin
        → reads the password from standard input (for automation); never put it on the command line or in a file

   It connects as the ADMIN database role (DATABASE_ADMIN_URL), because the application role cannot create platform administrators.
   The password is never printed, logged or stored: only its Argon2id hash reaches the database. */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function readArgs(argv: string[]): { email: string; name: string; passwordStdin: boolean } {
  const args = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (!key?.startsWith('--')) fail(`Unexpected argument: ${key ?? ''}`);
    if (key === '--password-stdin') args.set(key, true);
    else {
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) fail(`${key} needs a value`);
      args.set(key, value);
    }
  }
  const email = args.get('--email');
  const name = args.get('--name');
  if (typeof email !== 'string' || typeof name !== 'string') fail('Usage: admin:create --email <address> --name "<full name>" [--password-stdin]');
  return { email: email.trim().toLowerCase(), name: name.trim(), passwordStdin: args.get('--password-stdin') === true };
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8').replace(/[\r\n]+$/, '');
}

function promptHidden(label: string): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) return Promise.reject(new Error('There is no interactive terminal. Pipe the password in with --password-stdin.'));
  process.stderr.write(label);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');
  return new Promise((resolve, reject) => {
    let buffer = '';
    const finish = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off('data', onData);
      process.stderr.write('\n');
    };
    const onData = (chunk: string) => {
      const next = editLine(buffer, chunk);
      buffer = next.buffer;
      if (next.aborted) {
        finish();
        reject(new Error('Cancelled.'));
      } else if (next.done) {
        finish();
        resolve(buffer);
      }
    };
    stdin.on('data', onData);
  });
}

const MESSAGES: Record<string, string> = {
  too_short: 'is too short (at least 10 characters)',
  too_long: 'is too long (at most 128 characters)',
  too_common: 'is a very common password',
  too_repetitive: 'repeats the same few characters',
  contains_identity: 'contains your name or e-mail',
};

async function main(): Promise<void> {
  const { email, name, passwordStdin } = readArgs(process.argv.slice(2));
  if (!EMAIL.test(email) || email.length > 254) fail('That e-mail address is not valid.');
  if (name === '' || name.length > 120) fail('The name must be 1–120 characters.');
  const url = process.env.DATABASE_ADMIN_URL;
  if (!url) fail('DATABASE_ADMIN_URL is not set (run through `npm run admin:create`, which loads .env).');

  let password: string;
  if (passwordStdin) {
    password = await readStdin();
  } else {
    password = await promptHidden('New password: ');
    const again = await promptHidden('Repeat it:   ');
    if (again !== password) fail('The two passwords are different. Nothing was created.');
  }

  const issues = checkPasswordPolicy(password, { email, name });
  if (issues.length > 0) fail(`That password ${issues.map((issue) => MESSAGES[issue] ?? issue).join(' and ')}. Nothing was created.`);

  const hash = await hashPassword(password);
  const client = new Client({ connectionString: url });
  try {
    await client.connect();
    await client.query(`insert into platform_admins (email, name, state, password_hash) values ($1, $2, 'active', $3)`, [email, name, hash]);
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (isEmailUnavailable(error)) fail('That e-mail address cannot be used for a new account. Nothing was created.'); // ONE answer for every clash (UA-3): it does not say who holds the address
    if (code === '23505') fail('The database refused these values. Nothing was created.');
    if (code === '23514') fail('The database refused these values. Nothing was created.');
    fail('Could not reach or write to the database. Is it running (npm run db:up)? Nothing was created.');
  } finally {
    await client.end().catch(() => undefined);
  }
  process.stdout.write(`Platform administrator created: ${email}\n`);
}

main().catch((error: unknown) => fail(error instanceof Error ? error.message : 'Failed.'));
