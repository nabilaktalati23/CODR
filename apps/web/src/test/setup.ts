import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach } from 'vitest';

// Testing Library only auto-cleans when Vitest globals are on; we keep globals off, so do it here.
afterEach(() => {
  cleanup();
});

// Almost every test mounts the whole app (router, providers, a screen) and takes 1–3 s; with the files running in parallel the default
// 1 s wait of findBy*/waitFor ran out now and then (a flaky «Unable to find h1»). The wait only matters when something is really missing.
configure({ asyncUtilTimeout: 5000 });
