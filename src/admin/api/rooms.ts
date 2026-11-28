import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { requireRole } from '../auth.js';

interface RoomBody {
  building: string;
  roomNo: string;
  zone: string;
  floor?: number;
  capacity?: number;
  equipment?: string;
}

export function registerRooms(app: FastifyInstance, db: Pool): void {
  app.get('/api/rooms', { preHandler: requireRole('admin', 'shift_supervisor', 'coordinator') }, async () => {
    const res = await db.query(
      `select id, building, room_no, zone, floor, capacity, equipment from rooms order by building, room_no`,
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      building: r.building,
      roomNo: r.room_no,
      zone: r.zone,
      floor: r.floor,
      capacity: r.capacity,
      equipment: r.equipment,
    }));
  });

  app.post<{ Body: RoomBody }>('/api/rooms', { preHandler: requireRole('admin') }, async (req, reply) => {
    const b = req.body;
    const res = await db.query(
      `insert into rooms (building, room_no, zone, floor, capacity, equipment)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [b.building, b.roomNo, b.zone, b.floor ?? null, b.capacity ?? null, b.equipment ?? null],
    );
    reply.code(201);
    return { id: String(res.rows[0].id) };
  });
}
