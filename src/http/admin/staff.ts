import { writeAudit } from '../../admin/audit.js';
import { withTx } from '../../assign/engine.js';
import { createLinkCode } from '../../auth/linkCodes.js';
import { clock, fail, guard, isUuid, json, MANAGERS, patchSet, readJson, type AdminCtx } from './context.js';

interface StaffInput {
  name?: string;
  phone?: string | null;
  zones?: string[];
  role?: 'staff' | 'coordinator' | 'shift_supervisor' | 'admin' | 'booker';
  position?: string | null;
  status?: 'ACTIVE' | 'SUSPENDED';
}

const COLUMNS = { name: 'name', phone: 'phone', zones: 'zones', role: 'role', status: 'status', position: 'position' };

export function staffHandlers(ctx: AdminCtx) {
  return {
    // The list never carries phone numbers; a phone is read only through `phone`,
    // which logs every view (spec section 3).
    async list(req: Request): Promise<Response> {
      const user = await guard(ctx, req, MANAGERS);
      if (user instanceof Response) return user;
      const rows = (
        await ctx.getDeps().db.query(
          `select id, name, position, zones, role, status, line_user_id is not null as linked, line_blocked_at is not null as blocked
             from staff order by name`,
        )
      ).rows;
      return json(
        rows.map((r) => ({
          id: String(r.id),
          name: r.name,
          position: r.position,
          zones: r.zones,
          role: r.role,
          status: r.status,
          linked: r.linked,
          blocked: r.blocked,
        })),
      );
    },

    async create(req: Request): Promise<Response> {
      const user = await guard(ctx, req, ['admin']);
      if (user instanceof Response) return user;
      const b = await readJson<StaffInput>(req);
      if (!b?.name) return fail(400, 'ต้องระบุชื่อ');
      const db = ctx.getDeps().db;
      const id = (
        await db.query(`insert into staff (name, phone, zones, role, position) values ($1, $2, $3, $4, $5) returning id`, [
          b.name,
          b.phone ?? null,
          b.zones ?? [],
          b.role ?? 'staff',
          b.position?.trim() || null,
        ])
      ).rows[0].id;
      await writeAudit(db, { actor: user.id, action: 'staff.create', target: `staff:${id}`, payload: { ...b, phone: b.phone ? '***' : null } });
      return json({ id: String(id) }, 201);
    },

    async update(req: Request, id: string): Promise<Response> {
      const user = await guard(ctx, req, ['admin']);
      if (user instanceof Response) return user;
      if (!isUuid(id)) return fail(404, 'ไม่พบเจ้าหน้าที่');
      const b = await readJson<StaffInput>(req);
      const set = b && patchSet(b as Record<string, unknown>, COLUMNS);
      if (!set) return fail(400, 'ไม่มีข้อมูลที่จะแก้ไข');
      const db = ctx.getDeps().db;
      const res = await db.query(`update staff set ${set.sql} where id = $1 returning id`, [id, ...set.values]);
      if (res.rowCount === 0) return fail(404, 'ไม่พบเจ้าหน้าที่');
      await writeAudit(db, {
        actor: user.id,
        action: 'staff.update',
        target: `staff:${id}`,
        payload: { ...b!, ...(b && 'phone' in b ? { phone: '***' } : {}) },
      });
      return json({ ok: true });
    },

    async linkCode(req: Request, id: string): Promise<Response> {
      const user = await guard(ctx, req, ['admin']);
      if (user instanceof Response) return user;
      if (!isUuid(id)) return fail(404, 'ไม่พบเจ้าหน้าที่');
      const db = ctx.getDeps().db;
      const exists = await db.query(`select 1 from staff where id = $1`, [id]);
      if (exists.rowCount === 0) return fail(404, 'ไม่พบเจ้าหน้าที่');
      const code = await createLinkCode(db, id, clock(ctx));
      await writeAudit(db, { actor: user.id, action: 'staff.link_code', target: `staff:${id}` });
      return json({ url: `${ctx.baseUrl}/link/${code}` }, 201);
    },

    // Number, phone_views row and audit row are written in one transaction: if the
    // view cannot be logged, the number is not sent.
    async phone(req: Request, id: string): Promise<Response> {
      const user = await guard(ctx, req, MANAGERS);
      if (user instanceof Response) return user;
      if (!isUuid(id)) return fail(404, 'ไม่พบเจ้าหน้าที่');
      const phone = await withTx(ctx.getDeps().db, async (c) => {
        const s = await c.query(`select phone from staff where id = $1`, [id]);
        if (s.rowCount === 0) return undefined;
        await c.query(`insert into phone_views (viewer, staff_id) values ($1, $2)`, [user.id, id]);
        await writeAudit(c, { actor: user.id, action: 'phone.view', target: `staff:${id}` });
        return s.rows[0].phone as string | null;
      });
      if (phone === undefined) return fail(404, 'ไม่พบเจ้าหน้าที่');
      return json({ phone });
    },
  };
}
