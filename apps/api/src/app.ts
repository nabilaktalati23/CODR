import helmet from '@fastify/helmet';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import type { Writable } from 'node:stream';
import { registerAuth, type AuthOptions } from './auth/plugin.js';
import type { Config } from './config.js';
import { registerClientAddress } from './http/clientAddress.js';
import { ApiHttpError } from './http/errors.js';
import { createBackground, type Background } from './http/background.js';
import { serializeRequest } from './http/logging.js';
import { createInvitationService } from './invitations/service.js';
import { registerInvitationRoutes } from './invitations/routes.js';
import type { Mailer } from './mail/mailer.js';
import { createMailer } from './mail/provider.js';
import { createMemberService } from './members/service.js';
import { registerPlanRoutes } from './plan/routes.js';
import { registerDeliveryRoutes } from './delivery/routes.js';
import { createDeliveryService } from './delivery/service.js';
import { registerReleaseRoutes } from './delivery/releaseRoutes.js';
import { createReleaseService } from './delivery/releaseService.js';
import { registerReviewLinkRoutes } from './delivery/reviewLinkRoutes.js';
import { createReviewLinkService } from './delivery/reviewLinkService.js';
import { registerStatsRoutes } from './stats/routes.js';
import { createStatsService } from './stats/service.js';
import { createTaskDetailService } from './tasks/detail.js';
import { registerTaskDetailRoutes } from './tasks/detailRoutes.js';
import { registerTaskRoutes } from './tasks/routes.js';
import { createTaskService } from './tasks/service.js';
import { createPlanService } from './plan/service.js';
import { registerBlueprintRoutes } from './blueprints/routes.js';
import { createBlueprintService } from './blueprints/service.js';
import { registerProjectRoutes } from './projects/routes.js';
import { createProjectService } from './projects/service.js';
import { registerMemberRoutes } from './members/routes.js';
import { registerPlatformRoutes } from './platform/routes.js';
import { healthRoutes } from './routes/health.js';

export type BuildOptions = AuthOptions & {
  /** Tests pass a stream to read the log lines. */
  logStream?: Writable;
  /** Default: chosen by the configuration (mail/provider.ts createMailer): none when MAIL_ENABLED=false, otherwise Gmail API (MAIL_PROVIDER=gmail-api) or Resend (RESEND_API_KEY); one
      of them is required in production, and without one the local outbox is used (development only). Tests pass an in-memory one. */
  mailer?: Mailer;
};

declare module 'fastify' {
  interface FastifyInstance {
    /** Work running after the answer was sent; `await app.background.settled()` waits for it (tests, shutdown). */
    background: Background;
  }
}

/** Every error leaves the API in this one shape. `code` is stable and machine-readable; `message` is a safe, generic sentence. */
export type ApiErrorBody = { error: { code: string; message: string } };

const GENERIC: Record<number, { code: string; message: string }> = {
  400: { code: 'bad_request', message: 'The request is not valid.' },
  401: { code: 'unauthenticated', message: 'Authentication is required.' },
  403: { code: 'forbidden', message: 'You are not allowed to do this.' },
  404: { code: 'not_found', message: 'Not found.' },
  405: { code: 'method_not_allowed', message: 'This method is not allowed here.' },
  413: { code: 'payload_too_large', message: 'The request body is too large.' },
  415: { code: 'unsupported_media_type', message: 'Send the body as application/json.' },
  429: { code: 'rate_limited', message: 'Too many requests. Try again later.' },
};

function body(status: number): ApiErrorBody {
  const known = GENERIC[status];
  if (known) return { error: known };
  return status >= 500 ? { error: { code: 'internal_error', message: 'Something went wrong on our side.' } } : { error: { code: 'bad_request', message: 'The request is not valid.' } };
}

export async function buildApp(config: Config, options: BuildOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      config.logLevel === 'silent'
        ? false
        : {
            level: config.logLevel,
            ...(options.logStream ? { stream: options.logStream } : {}),
            // Credentials must never be written to a log, even by accident.
            redact: {
              paths: ['headers.authorization', 'headers.cookie', '*.headers.authorization', '*.headers.cookie', 'headers["set-cookie"]', '*.headers["set-cookie"]', 'headers["x-codr-proxy-secret"]', '*.headers["x-codr-proxy-secret"]'],
              censor: '[redacted]',
            },
            // …and neither may the query string: `GET /auth/invitation?token=…` would put a live one-time token in the log (http/logging.ts).
            serializers: { req: serializeRequest },
          },
    trustProxy: config.trustProxy,
    bodyLimit: 1_048_576, // 1 MB: the API takes small JSON documents only
    requestIdHeader: false, // never trust an id sent by the client
    genReqId: () => crypto.randomUUID(),
  });

  await app.register(helmet, {
    // It is a JSON API: nothing may be framed, scripted or embedded from it.
    // useDefaults: false — Helmet's own defaults would MERGE in script-src/style-src/img-src…; here only these four lines apply.
    contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] } },
    frameguard: { action: 'deny' },
    crossOriginResourcePolicy: { policy: 'same-site' },
    referrerPolicy: { policy: 'no-referrer' },
    hsts: config.nodeEnv === 'production' ? { maxAge: 15_552_000, includeSubDomains: true } : false,
  });

  // JSON is the only body format this API reads. Fastify also ships a text/plain parser: remove it, so other types answer 415.
  app.removeContentTypeParser('text/plain');

  // An EMPTY body with «Content-Type: application/json» is not an error here (a browser client sets that header on every request,
  // including a logout that has nothing to send). Everything else stays as strict as Fastify's own parser: it still refuses
  // malformed JSON and `__proto__` / `constructor` poisoning (both answered 400), and the 1 MB limit still applies.
  const strictJson = app.getDefaultJsonParser('error', 'error');
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    if (body === '') return done(null, undefined);
    strictJson(request, String(body), (error, parsed) => {
      if (error) {
        (error as { statusCode?: number }).statusCode = 400;
        return done(error, undefined);
      }
      done(null, parsed);
    });
  });

  // Answers are personal data: never let a browser or a proxy keep a copy.
  app.addHook('onSend', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    reply.header('X-Request-Id', request.id);
  });

  app.setNotFoundHandler((_request, reply) => reply.status(404).send(body(404)));

  app.setErrorHandler((error: FastifyError, request, reply) => {
    // An error written FOR the client (fixed text, stable code): sent as is.
    if (error instanceof ApiHttpError) {
      request.log.info({ code: error.code, status: error.status }, 'request rejected');
      for (const [name, value] of Object.entries(error.headers)) reply.header(name, value);
      return reply.status(error.status).send({ error: { code: error.code, message: error.message, ...(error.fields ? { fields: error.fields } : {}) } });
    }
    const status = typeof error.statusCode === 'number' && error.statusCode >= 400 ? error.statusCode : 500;
    // The full error (with its stack) goes to the server log only; the client gets a generic sentence.
    if (status >= 500) request.log.error({ err: error }, 'unhandled error');
    else request.log.info({ code: error.code, status }, 'request rejected');
    return reply.status(status).send(body(status));
  });

  registerClientAddress(app, config); // before the auth plugin: its limits and lock-out read `request.clientIp`
  const kit = await registerAuth(app, config, options);
  const now = options.now ?? (() => new Date());
  const background = createBackground();
  app.decorate('background', background);
  app.addHook('onClose', async () => background.settled());
  const invitations = createInvitationService({ db: options.db, config, mailer: options.mailer ?? createMailer(config, { report: (failure) => app.log.warn(failure, 'the e-mail provider did not accept a message') }), passwords: kit.passwords, now });
  await registerInvitationRoutes(app, { service: invitations, background });
  await registerPlatformRoutes(app, { db: options.db, now, invitations });
  await registerMemberRoutes(app, { service: createMemberService({ db: options.db, invitations, now }) });
  await registerProjectRoutes(app, { service: createProjectService({ db: options.db, now }) });
  await registerBlueprintRoutes(app, { service: createBlueprintService({ db: options.db }) });
  await registerPlanRoutes(app, { service: createPlanService({ db: options.db, now }) });
  const taskService = createTaskService({ db: options.db, now });
  await registerTaskRoutes(app, { service: taskService });
  await registerTaskDetailRoutes(app, { service: createTaskDetailService({ db: options.db, tasks: taskService }) });
  await registerStatsRoutes(app, { service: createStatsService({ db: options.db, now }) });
  await registerDeliveryRoutes(app, { service: createDeliveryService({ db: options.db, now }) });
  await registerReleaseRoutes(app, { service: createReleaseService({ db: options.db, now }) });
  await registerReviewLinkRoutes(app, { service: createReviewLinkService({ db: options.db, appOrigin: config.appOrigin }) });
  await app.register(healthRoutes);
  return app;
}
