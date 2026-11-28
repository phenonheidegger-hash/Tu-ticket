import { writeAudit } from '../../admin/audit.js';
import { fail, guard, isUuid, json, type AdminCtx } from './context.js';

export function presenterHandlers(ctx: AdminCtx) {
  return {
    async list(req: Request): Promise<Response> {
      const user = await guard(ctx, req, ['admin']);
      if (user instanceof Response) return user;
      const status = new URL(req.url).searchParams.get('status');
      const rows = (
        await ctx.getDeps().db.query(
          `select id, name, status from external_presenters where ($1::text is null or status = $1) order by name`,
          [status],
        )
      ).rows;
      return json(rows.map((r) => ({ id: String(r.id), name: r.name, status: r.status })));
    },

    async approve(req: Request, id: string): Promise<Response> {
      const user = await guard(ctx, req, ['admin']);
      if (user instanceof Response) return user;
      if (!isUuid(id)) return fail(404, 'ไม่พบวิทยากร');
      const db = ctx.getDeps().db;
      const res = await db.query(`update external_presenters set status = 'APPROVED' where id = $1 returning id`, [id]);
      if (res.rowCount === 0) return fail(404, 'ไม่พบวิทยากร');
      await writeAudit(db, { actor: user.id, action: 'presenter.approve', target: `presenter:${id}` });
      return json({ ok: true });
    },
  };
}
