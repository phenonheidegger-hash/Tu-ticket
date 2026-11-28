import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { mountAdmin } from './admin/app.js';
import type { AdminUser } from './admin/auth.js';
import { registerCalendar } from './routes/calendar.js';
import { createLineHandler, notifyAndSchedule } from './line/dispatcher.js';
import { handleWebhook } from './line/webhook.js';
import type { Notifier } from './line/notifier.js';
import type { JobQueue } from './jobs/queue.js';

export interface ServerConfig {
  db: Pool;
  channelSecret: string;
  notifier: Notifier;
  queue: JobQueue;
  feedSecret: string;
  // Supplies the signed-in admin for a request. Until the sign-in is decided,
  // a deployment must pass one; the default in the entry point refuses everyone.
  resolveUser: (req: FastifyRequest) => Promise<AdminUser | null>;
}

// One Fastify app: the LINE webhook (raw body, verified), the admin API and screens,
// and the calendar feed. The webhook's raw-body parser is scoped to its own
// encapsulated context, so the JSON admin routes keep the normal parser.
export async function buildServer(cfg: ServerConfig): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  const handle = createLineHandler({ db: cfg.db, notifier: cfg.notifier, queue: cfg.queue });

  await app.register(async (scope) => {
    scope.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => {
      done(null, body);
    });
    scope.post('/line/webhook', async (req, reply) => {
      const signature = String(req.headers['x-line-signature'] ?? '');
      const res = await handleWebhook(
        { channelSecret: cfg.channelSecret, handleEvent: handle },
        req.body as Buffer,
        signature,
      );
      reply.code(res.status);
      return res.status === 200 ? {} : { error: 'bad signature' };
    });
  });

  mountAdmin(app, {
    db: cfg.db,
    resolveUser: cfg.resolveUser,
    // A supervisor's override must push the new card, or the chosen staff never hears of it.
    onAssigned: (assignmentId) =>
      notifyAndSchedule({ db: cfg.db, notifier: cfg.notifier, queue: cfg.queue }, assignmentId),
  });
  registerCalendar(app, cfg.db, cfg.feedSecret);
  return app;
}
