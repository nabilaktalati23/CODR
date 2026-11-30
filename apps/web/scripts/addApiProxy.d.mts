export const WORKER_FILE: string;
export const ROUTES_FILE: string;
export const API_ROUTES: string[];
export function routesFile(): string;
export function workerProblem(source: string): string | null;
export function apiRedirectRule(redirects: string): string | null;
export function addApiProxy(options: { workerSource: string; outDir: string }): { files: string[] };
