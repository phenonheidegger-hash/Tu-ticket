import { writeAudit } from '../../admin/audit.js';
import type { AdminRole } from '../../admin/auth.js';
import { createPresenterLinkCode } from '../../auth/linkCodes.js';
import { clock, fail, guard, isUuid, json, readJson, type AdminCtx } from './context.js';

// External presenters: added and managed by admins and coordinators (spec 4.3.1).
const ROLES: AdminRole[] = ['admin', 'coordinator'];
const MAX_RANGE_MS = 62 * 86400_000;
const NOT_FOUND = 'ไม่พบวิทยากร';

interface PresenterInput {
  name?: unknown;
  contact?: unknown;
  status?: unknown;
}

const text = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.trim() && v.trim().length <= max ? v.trim() : null;

export function presenterHandlers(ctx: AdminCtx) {
  async function exists(id: string): Promise<boolean> {
    return isUuid(id) && (await ctx.getDeps().db.query(`select 1 from external_presenters where id = $1`, [id])).rowCount === 1;
  }

  return {
    async list(req: Request): Promise<Response> {
      const user = await guard(ctx, req, ROLES);
      if (user instanceof Response) return user;
      const status = new URL(req.url).searchParams.get('status');
      const rows = (
        await ctx.getDeps().db.query(
          `select id, name, contact, status, line_user_id is not null as linked
             from external_presenters where ($1::text is null or status = $1) order by name`,
          [status],
        )
      ).rows;
      return json(
        rows.map((r) => ({ id: String(r.id), name: r.name, contact: r.contact, status: r.status, linked: r.linked })),
      );
    },

    async create(req: Request): Promise<Response> {
      const user = await guard(ctx, req, ROLES);
      if (user instanceof Response) return user;
      const b = await readJson<PresenterInput>(req);
      const name = text(b?.name, 200);
      if (!name) return fail(400, 'กรุณาระบุชื่อวิทยากร');
      const contact = b?.contact === undefined || b?.contact === '' ? null : text(b.contact, 200);
      if (b?.contact && !contact) return fail(400, 'ช่องทางติดต่อยาวเกินไป');
      const db = ctx.getDeps().db;
      const id = String(
        (await db.query(`insert into external_presenters (name, contact) values ($1, $2) returning id`, [name, contact]))
          .rows[0].id,
      );
      await writeAudit(db, { actor: user.id, action: 'presenter.create', target: `presenter:${id}`, payload: { name } });
      return json({ id }, 201);
    },

    // Suspend ("SUSPENDED") or reinstate ("APPROVED"); name and contact can be fixed too.
    async update(req: Request, id: string): Promise<Response> {
      const user = await guard(ctx, req, ROLES);
      if (user instanceof Response) return user;
      if (!(await exists(id))) return fail(404, NOT_FOUND);
      const b = await readJson<PresenterInput>(req);
      if (!b) return fail(400, 'ไม่มีข้อมูลที่จะแก้ไข');
      const sets: string[] = [];
      const values: unknown[] = [];
      if (b.status !== undefined) {
        if (b.status !== 'APPROVED' && b.status !== 'SUSPENDED') return fail(400, 'สถานะต้องเป็น อนุมัติ หรือ ระงับ');
        values.push(b.status);
        sets.push(`status = $${values.length + 1}`);
      }
      if (b.name !== undefined) {
        const name = text(b.name, 200);
        if (!name) return fail(400, 'กรุณาระบุชื่อวิทยากร');
        values.push(name);
        sets.push(`name = $${values.length + 1}`);
      }
      if (b.contact !== undefined) {
        values.push(text(b.contact, 200));
        sets.push(`contact = $${values.length + 1}`);
      }
      if (sets.length === 0) return fail(400, 'ไม่มีข้อมูลที่จะแก้ไข');
      const db = ctx.getDeps().db;
      await db.query(`update external_presenters set ${sets.join(', ')} where id = $1`, [id, ...values]);
      // A link already sent must not undo a suspension: cancel unused ones.
      if (b.status === 'SUSPENDED') {
        await db.query(`update staff_link_codes set used_at = $2 where presenter_id = $1 and used_at is null`, [id, clock(ctx)]);
      }
      await writeAudit(db, {
        actor: user.id,
        action: 'presenter.update',
        target: `presenter:${id}`,
        payload: { status: b.status, name: b.name },
      });
      return json({ ok: true });
    },

    // Kept from round 1: the "approve" button on pending presenters.
    async approve(req: Request, id: string): Promise<Response> {
      const user = await guard(ctx, req, ROLES);
      if (user instanceof Response) return user;
      if (!(await exists(id))) return fail(404, NOT_FOUND);
      const db = ctx.getDeps().db;
      await db.query(`update external_presenters set status = 'APPROVED' where id = $1`, [id]);
      await writeAudit(db, { actor: user.id, action: 'presenter.approve', target: `presenter:${id}` });
      return json({ ok: true });
    },

    async linkCode(req: Request, id: string): Promise<Response> {
      const user = await guard(ctx, req, ROLES);
      if (user instanceof Response) return user;
      if (!(await exists(id))) return fail(404, NOT_FOUND);
      const db = ctx.getDeps().db;
      const code = await createPresenterLinkCode(db, id, clock(ctx));
      await writeAudit(db, { actor: user.id, action: 'presenter.link_code', target: `presenter:${id}` });
      return json({ url: `${ctx.baseUrl}/link/${code}` }, 201);
    },

    // Classes in a date range (at most about 2 months), with their current presenter.
    async sessions(req: Request, id: string): Promise<Response> {
      const user = await guard(ctx, req, ROLES);
      if (user instanceof Response) return user;
      if (!(await exists(id))) return fail(404, NOT_FOUND);
      const url = new URL(req.url);
      const from = new Date(url.searchParams.get('from') ?? '');
      const to = new Date(url.searchParams.get('to') ?? '');
      if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) {
        return fail(400, 'ช่วงวันที่ไม่ถูกต้อง');
      }
      if (to.getTime() - from.getTime() > MAX_RANGE_MS) return fail(400, 'เลือกช่วงได้ไม่เกิน 2 เดือน');
      const rows = (
        await ctx.getDeps().db.query(
          `select s.id, s.start_at, s.end_at, s.instructor_name, s.external_presenter_id,
                  r.building || '-' || r.room_no as room, p.code as program
             from sessions s
             join rooms r on r.id = s.room_id
             left join programs p on p.id = s.program_id
            where s.start_at < $2 and s.end_at > $1
            order by s.start_at, room`,
          [from, to],
        )
      ).rows;
      return json(
        rows.map((r) => ({
          id: String(r.id),
          startAt: r.start_at,
          endAt: r.end_at,
          room: r.room,
          program: r.program ?? null,
          instructor: r.instructor_name ?? null,
          presenterId: r.external_presenter_id ? String(r.external_presenter_id) : null,
        })),
      );
    },

    async assignSession(req: Request, id: string): Promise<Response> {
      const user = await guard(ctx, req, ROLES);
      if (user instanceof Response) return user;
      if (!(await exists(id))) return fail(404, NOT_FOUND);
      const b = await readJson<{ sessionId?: unknown }>(req);
      if (!isUuid(b?.sessionId)) return fail(404, 'ไม่พบคาบ');
      const db = ctx.getDeps().db;
      const res = await db.query(`update sessions set external_presenter_id = $2 where id = $1 returning id`, [b.sessionId, id]);
      if (res.rowCount === 0) return fail(404, 'ไม่พบคาบ');
      await writeAudit(db, { actor: user.id, action: 'presenter.assign_session', target: `presenter:${id}`, payload: { sessionId: b.sessionId } });
      return json({ ok: true });
    },

    // Clears the class only when it belongs to this presenter.
    async unassignSession(req: Request, id: string): Promise<Response> {
      const user = await guard(ctx, req, ROLES);
      if (user instanceof Response) return user;
      if (!(await exists(id))) return fail(404, NOT_FOUND);
      const b = await readJson<{ sessionId?: unknown }>(req);
      if (!isUuid(b?.sessionId)) return fail(404, 'ไม่พบคาบ');
      const db = ctx.getDeps().db;
      const res = await db.query(
        `update sessions set external_presenter_id = null where id = $1 and external_presenter_id = $2 returning id`,
        [b.sessionId, id],
      );
      if (res.rowCount === 0) return fail(404, 'ไม่พบคาบของวิทยากรนี้');
      await writeAudit(db, { actor: user.id, action: 'presenter.unassign_session', target: `presenter:${id}`, payload: { sessionId: b.sessionId } });
      return json({ ok: true });
    },
  };
}
