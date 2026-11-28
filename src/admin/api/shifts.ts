import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { requireRole } from '../auth.js';

interface ShiftBody {
  staffId: string;
  zone: string;
  startAt: string;
  endAt: string;
}

export function registerShifts(app: FastifyInstance, db: Pool): void {
  app.post<{ Body: ShiftBody }>(
    '/api/shifts',
    { preHandler: requireRole('admin', 'shift_supervisor') },
    async (req, reply) => {
      const b = req.body;
      const res = await db.query(
        `insert into shifts (staff_id, zone, start_at, end_at) values ($1, $2, $3, $4) returning id`,
        [b.staffId, b.zone, b.startAt, b.endAt],
      );
      reply.code(201);
      return { id: String(res.rows[0].id) };
    },
  );
}
