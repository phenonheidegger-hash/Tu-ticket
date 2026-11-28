import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { requireRole } from '../auth.js';
import { withTx } from '../../assign/engine.js';

// Returns a staff phone number, and records who looked, in one transaction:
// if the view cannot be logged, the number is not sent.
export function registerPhone(app: FastifyInstance, db: Pool): void {
  app.get<{ Params: { id: string } }>(
    '/api/staff/:id/phone',
    { preHandler: requireRole('coordinator', 'shift_supervisor', 'admin') },
    async (req, reply) => {
      const viewer = req.adminUser!.id;
      const phone = await withTx(db, async (c) => {
        const s = await c.query('select phone from staff where id = $1', [req.params.id]);
        if (s.rowCount === 0) return undefined;
        await c.query('insert into phone_views (viewer, staff_id) values ($1, $2)', [viewer, req.params.id]);
        return s.rows[0].phone as string | null;
      });
      if (phone === undefined) {
        reply.code(404);
        return { error: 'not found' };
      }
      return { phone };
    },
  );
}
