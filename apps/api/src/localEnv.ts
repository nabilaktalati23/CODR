/* Local convenience, never a requirement: `npm start` loads `.env` when the file exists (what `npm run dev` does with --env-file) and says nothing when it does not,
   which is the normal case on a hosting platform: it sets every variable itself. A variable that is already set is never overridden, so the platform's
   environment always wins over the file. Any other problem (a folder where the file should be, no permission) is NOT hidden. */
export function loadLocalEnv(file = '.env'): boolean {
  try {
    process.loadEnvFile(file);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}
