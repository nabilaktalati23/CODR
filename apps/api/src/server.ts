import { buildApp } from './app.js';
import { ConfigError, loadConfig } from './config.js';
import { createDatabase } from './db/database.js';
import { loadLocalEnv } from './localEnv.js';

/* Process entry point: `npm run dev` / `npm start`. Everything testable lives in app.ts and config.ts. */
async function main(): Promise<void> {
  loadLocalEnv(); // before the settings are read; no .env file is normal on a hosting platform (and prints nothing)
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(`${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }

  const db = createDatabase(config.databaseUrl);
  const app = await buildApp(config, { db });

  const stop = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    await app.close();
    await db.close();
    process.exit(0);
  };
  process.once('SIGINT', () => void stop('SIGINT'));
  process.once('SIGTERM', () => void stop('SIGTERM'));

  await app.listen({ host: config.host, port: config.port });
}

main().catch((error: unknown) => {
  process.stderr.write(`Failed to start: ${error instanceof Error ? error.message : 'unknown error'}\n`);
  process.exit(1);
});
