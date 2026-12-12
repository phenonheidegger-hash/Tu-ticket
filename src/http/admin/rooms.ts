import { writeAudit } from '../../admin/audit.js';
import { fail, guard, isUuid, json, MANAGERS, patchSet, readJson, type AdminCtx } from './context.js';

interface RoomInput {
  building?: string;
  roomNo?: string;
  zone?: string;
  floor?: number | null;
  capacity?: number | null;
  equipment?: string | null;
}

const COLUMNS = { building: 'building', roomNo: 'room_no', zone: 'zone', floor: 'floor', capacity: 'capacity', equipment: 'equipment' };

export function roomHandlers(ctx: AdminCtx) {
  return {
    async list(req: Request): Promise<Response> {
      const user = await guard(ctx, req, MANAGERS);
      if (user instanceof Response) return user;
      const rows = (
        await ctx.getDeps().db.query(
          `select id, code, building, room_no, zone, floor, capacity, equipment from rooms order by code`,
        )
      ).rows;
      return json(
        rows.map((r) => ({
          id: String(r.id),
          code: r.code,
          building: r.building,
          roomNo: r.room_no,
          zone: r.zone,
          floor: r.floor,
          capacity: r.capacity,
          equipment: r.equipment,
        })),
      );
    },

    async create(req: Request): Promise<Response> {
      const user = await guard(ctx, req, ['admin']);
      if (user instanceof Response) return user;
      const b = await readJson<RoomInput>(req);
      if (!b?.roomNo || !b.zone) return fail(400, 'ต้องระบุชื่อห้องและโซน');
      const db = ctx.getDeps().db;
      const id = (
        await db.query(
          `insert into rooms (building, room_no, zone, floor, capacity, equipment) values ($1, $2, $3, $4, $5, $6) returning id`,
          [b.building?.trim() ?? '', b.roomNo, b.zone, b.floor ?? null, b.capacity ?? null, b.equipment ?? null],
        )
      ).rows[0].id;
      await writeAudit(db, { actor: user.id, action: 'room.create', target: `room:${id}`, payload: b });
      return json({ id: String(id) }, 201);
    },

    async update(req: Request, id: string): Promise<Response> {
      const user = await guard(ctx, req, ['admin']);
      if (user instanceof Response) return user;
      if (!isUuid(id)) return fail(404, 'ไม่พบห้อง');
      const b = await readJson<RoomInput>(req);
      const set = b && patchSet(b as Record<string, unknown>, COLUMNS);
      if (!set) return fail(400, 'ไม่มีข้อมูลที่จะแก้ไข');
      const db = ctx.getDeps().db;
      const res = await db.query(`update rooms set ${set.sql} where id = $1 returning id`, [id, ...set.values]);
      if (res.rowCount === 0) return fail(404, 'ไม่พบห้อง');
      await writeAudit(db, { actor: user.id, action: 'room.update', target: `room:${id}`, payload: b! });
      return json({ ok: true });
    },
  };
}
