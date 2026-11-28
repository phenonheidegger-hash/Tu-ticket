import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { requireRole } from '../auth.js';

export function registerPresenters(app: FastifyInstance, db: Pool): void {
  app.get<{ Querystring: { status?: string } }>(
    '/api/presenters',
    { preHandler: requireRole('admin') },
    async (req) => {
      const status = req.query.status ?? null;
      const res = await db.query(
        `select id, name, status from external_presenters where ($1::text is null or status = $1) order by name`,
        [status],
      );
      return res.rows.map((r) => ({ id: String(r.id), name: r.name, status: r.status }));
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/presenters/:id/approve',
    { preHandler: requireRole('admin') },
    async (req, reply) => {
      const res = await db.query(
        `update external_presenters set status = 'APPROVED' where id = $1 returning id`,
        [req.params.id],
      );
      if (res.rowCount === 0) {
        reply.code(404);
        return { error: 'not found' };
      }
      return { ok: true };
    },
  );
}
