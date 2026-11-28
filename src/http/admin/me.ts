import { staffKpi } from '../../kpi/metrics.js';
import { ALL_ROLES, clock, fail, guard, json, type AdminCtx } from './context.js';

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
  };
}
