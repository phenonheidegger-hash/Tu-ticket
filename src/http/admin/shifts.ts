import { writeAudit } from '../../admin/audit.js';
import { fail, guard, isUuid, json, readJson, type AdminCtx } from './context.js';

interface ShiftInput {
  staffId?: string;
  zone?: string;
  startAt?: string;
  endAt?: string;
}

// Shifts must sit inside the cron hours (07:00–21:00 Bangkok, one calendar day),
// otherwise an unanswered card would wait until the next morning's first tick.
const BKK_MS = 7 * 3600_000;
const SHIFT_FIRST_MIN = 7 * 60;
const SHIFT_LAST_MIN = 21 * 60;
function withinCronHours(start: Date, end: Date): boolean {
  const s = new Date(start.getTime() + BKK_MS);
  const e = new Date(end.getTime() + BKK_MS);
  if (s.toISOString().slice(0, 10) !== e.toISOString().slice(0, 10)) return false;
  const minutes = (d: Date) => d.getUTCHours() * 60 + d.getUTCMinutes() + (d.getUTCSeconds() > 0 ? 1 : 0);
  return minutes(s) >= SHIFT_FIRST_MIN && minutes(e) <= SHIFT_LAST_MIN;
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
      if (!withinCronHours(start, end)) {
        return fail(400, 'เวรต้องอยู่ในวันเดียวกัน ระหว่าง 07:00–21:00 น. (ช่วงที่ระบบส่งต่องานอัตโนมัติ)');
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
