import { staffKpi } from '../../kpi/metrics.js';
import { writeAudit } from '../../admin/audit.js';
import { ALL_ROLES, clock, fail, guard, json, readJson, type AdminCtx } from './context.js';

// Bangkok month bounds for "YYYY-MM" (Thailand is UTC+7 all year).
export function monthRange(month: string): { from: Date; to: Date } {
  const [y, m] = month.split('-').map(Number);
  const from = new Date(`${month}-01T00:00:00+07:00`);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return { from, to: new Date(`${next}-01T00:00:00+07:00`) };
}

export function currentBangkokMonth(now: Date): string {
  return new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 7);
}

export function meHandlers(ctx: AdminCtx) {
  return {
    // GET /api/admin/me/kpi?month=YYYY-MM — always the signed-in person's own KPI.
    async kpi(req: Request): Promise<Response> {
      const user = await guard(ctx, req, ALL_ROLES);
      if (user instanceof Response) return user;
      const month = new URL(req.url).searchParams.get('month') ?? currentBangkokMonth(clock(ctx));
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return fail(400, 'รูปแบบเดือนต้องเป็น YYYY-MM');
      const { from, to } = monthRange(month);
      const kpi = await staffKpi(ctx.getDeps().db, user.id, from, to);
      return json({ staffId: user.id, month, kpi });
    },

    // PATCH /api/admin/me {position} — a person sets only their own job title; an empty one clears it.
    async update(req: Request): Promise<Response> {
      const user = await guard(ctx, req, ALL_ROLES);
      if (user instanceof Response) return user;
      const b = await readJson<{ position?: unknown }>(req);
      const raw = b?.position ?? ''; // the form leaves a blank field out: that clears it
      if (!b || typeof raw !== 'string' || raw.trim().length > 100) return fail(400, 'ตำแหน่งต้องเป็นข้อความไม่เกิน 100 ตัวอักษร');
      const position = raw.trim() || null;
      const db = ctx.getDeps().db;
      await db.query(`update staff set position = $2 where id = $1`, [user.id, position]);
      await writeAudit(db, { actor: user.id, action: 'staff.position', target: `staff:${user.id}`, payload: { position } });
      return json({ ok: true });
    },
  };
}
