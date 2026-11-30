export type ProxyEnv = {
  /** The API's origin, https://… with no path. */
  API_ORIGIN?: string;
  /** A Pages SECRET: the same text as PROXY_SHARED_SECRET on the API. */
  PROXY_SHARED_SECRET?: string;
  /** The Pages static-asset binding. */
  ASSETS?: { fetch(request: Request): Promise<Response> };
};
declare const worker: { fetch(request: Request, env?: ProxyEnv): Promise<Response> };
export default worker;
