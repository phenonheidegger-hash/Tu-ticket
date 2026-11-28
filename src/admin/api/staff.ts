import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { requireRole } from '../auth.js';

interface StaffBody {
  name: string;
  phone?: string;
  zones: string[];
  role?: 'staff' | 'coordinator' | 'shift_supervisor' | 'admin';
  lineUserId?: string;
}

// The list deliberately omits phone numbers. A phone is read only through the
// logged endpoint in the live-board task, so a list view cannot leak them.
export function registerStaff(app: FastifyInstance, db: Pool): void {
  app.get('/api/staff', { preHandler: requireRole('admin', 'shift_supervisor', 'coordinator') }, async () => {
    const res = await db.query(`select id, name, zones, role, status from staff order by name`);
    return res.rows.map((r) => ({
      id: String(r.id),
      name: r.name,
      zones: r.zones,
      role: r.role,
      status: r.status,
    }));
  });

  app.post<{ Body: StaffBody }>('/api/staff', { preHandler: requireRole('admin') }, async (req, reply) => {
    const b = req.body;
    const res = await db.query(
      `insert into staff (name, phone, zones, role, line_user_id)
       values ($1, $2, $3, $4, $5) returning id`,
      [b.name, b.phone ?? null, b.zones, b.role ?? 'staff', b.lineUserId ?? null],
    );
    reply.code(201);
    return { id: String(res.rows[0].id) };
  });
}
