import { writeAudit } from '../../admin/audit.js';
import { fail, guard, isUuid, json, readJson, type AdminCtx } from './context.js';

interface ShiftInput {
  staffId?: string;
  zone?: string;
  startAt?: string;
  endAt?: string;
}

export function shiftHandlers(ctx: AdminCtx) {
  return {
    async create(req: Request): Promise<Response> {
      const user = await guard(ctx, req, ['admin', 'shift_supervisor']);
      if (user instanceof Response) return user;
      const b = await readJson<ShiftInput>(req);
      if (!b || !isUuid(b.staffId) || !b.zone || !b.startAt || !b.endAt) {
        return fail(400, 'ต้องระบุเจ้าหน้าที่ โซน เวลาเริ่ม และเวลาจบ');
      }
      const start = new Date(b.startAt);
      const end = new Date(b.endAt);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
        return fail(400, 'เวลาเริ่มต้องมาก่อนเวลาจบ');
      }
      const db = ctx.getDeps().db;
      const staff = await db.query(`select 1 from staff where id = $1`, [b.staffId]);
      if (staff.rowCount === 0) return fail(400, 'ไม่พบเจ้าหน้าที่ที่เลือก');
      const id = (
        await db.query(`insert into shifts (staff_id, zone, start_at, end_at) values ($1, $2, $3, $4) returning id`, [
          b.staffId,
          b.zone,
          start,
          end,
        ])
      ).rows[0].id;
      await writeAudit(db, { actor: user.id, action: 'shift.create', target: `shift:${id}`, payload: b });
      return json({ id: String(id) }, 201);
    },

    async remove(req: Request, id: string): Promise<Response> {
      const user = await guard(ctx, req, ['admin', 'shift_supervisor']);
      if (user instanceof Response) return user;
      if (!isUuid(id)) return fail(404, 'ไม่พบเวร');
      const db = ctx.getDeps().db;
      const res = await db.query(`delete from shifts where id = $1 returning staff_id, zone, start_at, end_at`, [id]);
      if (res.rowCount === 0) return fail(404, 'ไม่พบเวร');
      await writeAudit(db, { actor: user.id, action: 'shift.delete', target: `shift:${id}`, payload: res.rows[0] });
      return json({ ok: true });
    },
  };
}
