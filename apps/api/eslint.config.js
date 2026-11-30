import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig([
  globalIgnores(['dist', 'coverage', 'node_modules', 'src/generated']),
  {
    files: ['**/*.{ts,js}'],
    extends: [tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2023,
      globals: globals.node,
    },
    rules: {
      // Secrets and personal data must never reach the logs through a stray console call: use the request logger.
      'no-console': 'error',
    },
  },
]);
