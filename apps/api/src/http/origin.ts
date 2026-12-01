import type { Config } from '../config.js';

/* CSRF layer 1: a request that changes data must come from OUR web app. «Ours» is, exactly, one of:
     - APP_ORIGIN (compared character for character, so `localhost` and `127.0.0.1`, two ports, http and https are all different origins), or
     - only when APP_PREVIEW_ORIGINS=true: `https://<ONE label>.<the host of APP_ORIGIN>`, for example `https://3f9c2a1b.codr-71y.pages.dev` (a Cloudflare Pages preview or branch
       deployment of the same project). The suffix is derived from APP_ORIGIN itself (config.ts), so it can never be a shared domain such as `pages.dev`: only whoever owns the project
       can create such a host. No other host, no port, no deeper subdomain, no scheme other than https is accepted. */

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function originAllowed(origin: string | undefined, config: Pick<Config, 'appOrigin' | 'previewOriginSuffix'>): boolean {
  if (origin === undefined) return false;
  if (origin === config.appOrigin) return true;
  const suffix = config.previewOriginSuffix;
  if (suffix === undefined) return false;
  const scheme = 'https://';
  if (!origin.startsWith(scheme) || !origin.endsWith(suffix) || origin.length <= scheme.length + suffix.length) return false;
  return LABEL.test(origin.slice(scheme.length, origin.length - suffix.length));
}
