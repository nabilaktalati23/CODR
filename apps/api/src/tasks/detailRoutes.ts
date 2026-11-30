import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiHttpError } from '../http/errors.js';
import type { TaskDetailService } from './detail.js';
import { MAX_FILE_BYTES } from './files.js';
import { parseComment } from './validation.js';

/* A task's detail, timeline, comments and files, «Görevlerim» and the review queue. «projects.read» only says «may ask»; who may do what is
   decided per project and per task in the service. A file is uploaded as the RAW body (no multipart: no extra dependency) with its name in
   the X-File-Name header, and is ALWAYS downloaded as an attachment. Unsafe calls need the Origin rule and the CSRF token. */

function user(request: FastifyRequest) {
  const principal = request.principal;
  if (principal?.kind !== 'user') throw new ApiHttpError(403, 'forbidden', 'You are not allowed to do this.'); // unreachable behind the guard
  return principal;
}

const UPLOAD_LIMIT = MAX_FILE_BYTES + 4096;

export async function registerTaskDetailRoutes(app: FastifyInstance, deps: { service: TaskDetailService }): Promise<void> {
  const { service } = deps;
  const read = { preHandler: app.auth.allowed('projects.read') };
  const queue = { preHandler: app.auth.allowed('review.queue') };
  const p = (request: FastifyRequest) => request.params as { id: string; taskId: string; attachmentId: string };

  // a file arrives as raw bytes; only this route accepts them (and only up to the file limit)
  // (the parser has no limit of its own: every route keeps the 1 MB of the server, and only the upload route raises it for itself)
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_request, body, done) => done(null, body));

  app.get('/projects/:id/tasks/:taskId', read, async (request) => service.detail(user(request), p(request).id, p(request).taskId));
  app.post('/projects/:id/tasks/:taskId/comments', read, async (request, reply) => reply.status(201).send(await service.comment(user(request), p(request).id, p(request).taskId, parseComment(request.body))));

  app.post('/projects/:id/tasks/:taskId/attachments', { ...read, bodyLimit: UPLOAD_LIMIT }, async (request, reply) => {
    const bytes = request.body;
    if (!Buffer.isBuffer(bytes)) throw new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', { fields: [{ field: 'file', code: 'empty_file' }] });
    const header = request.headers['x-file-name'];
    let name = '';
    try {
      name = typeof header === 'string' && header.length <= 1000 ? decodeURIComponent(header) : '';
    } catch {
      name = '';
    }
    return reply.status(201).send(await service.attach(user(request), p(request).id, p(request).taskId, name, bytes));
  });

  app.get('/projects/:id/tasks/:taskId/attachments/:attachmentId', read, async (request, reply) => {
    const file = await service.download(user(request), p(request).id, p(request).taskId, p(request).attachmentId);
    return reply
      .header('Content-Type', file.contentType)
      .header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "sandbox; default-src 'none'")
      .send(file.data);
  });
  app.delete('/projects/:id/tasks/:taskId/attachments/:attachmentId', read, async (request) => service.detach(user(request), p(request).id, p(request).taskId, p(request).attachmentId));

  app.get('/my/tasks', read, async (request) => service.mine(user(request)));
  app.get('/review-queue', queue, async (request) => service.queue(user(request)));
}
