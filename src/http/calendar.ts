import type { Pool } from 'pg';
import { calendarData } from '../calendar/calendarData.js';
import { buildIcs, type IcsEvent } from '../calendar/ics.js';
import { verifyFeedToken } from '../calendar/token.js';
import { ALL_ROLES, fail, guard, isUuid, json, type AdminCtx } from './admin/context.js';

// GET /api/admin/calendar?from&to&building&zone&roomId&program
// Role staff always gets only their own shifts, whatever the query asks for.
export function createCalendarApi(ctx: AdminCtx) {
  return async (req: Request): Promise<Response> => {
    const user = await guard(ctx, req, ALL_ROLES);
    if (user instanceof Response) return user;
    const q = new URL(req.url).searchParams;
    const from = new Date(q.get('from') ?? '');
    const to = new Date(q.get('to') ?? '');
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) {
      return fail(400, 'ต้องระบุช่วงเวลา from และ to');
    }
    if (to.getTime() - from.getTime() > 62 * 86400_000) return fail(400, 'ช่วงเวลายาวเกิน 2 เดือน');
    const roomId = q.get('roomId');
    const data = await calendarData(ctx.getDeps().db, {
      from,
      to,
      building: q.get('building') ?? undefined,
      zone: q.get('zone') ?? undefined,
      roomId: roomId && isUuid(roomId) ? roomId : undefined,
      programCode: q.get('program') ?? undefined,
      onlyStaffId: user.role === 'staff' ? user.id : undefined,
    });
    return json(data);
  };
}

// GET /calendar/<staffId>.ics?token=... — moved from the Fastify route, same
// behaviour: the staff member's shifts and the classes inside them in the same
// zone. A wrong token gets 404, so the feed does not reveal whether an id exists.
export function createIcsHandler(opts: { getDb: () => Pool; feedSecret: string }) {
  return async (req: Request, file: string): Promise<Response> => {
    const staffId = file.replace(/\.ics$/, '');
    const token = new URL(req.url).searchParams.get('token') ?? '';
    if (!isUuid(staffId) || !opts.feedSecret || !verifyFeedToken(staffId, token, opts.feedSecret)) {
      return new Response('not found', { status: 404 });
    }
    const db = opts.getDb();
    const shifts = (await db.query(`select id, zone, start_at, end_at from shifts where staff_id = $1`, [staffId])).rows;
    const sessions = (
      await db.query(
        `select x.id, x.start_at, x.end_at, b.building, b.room_no, p.code as program, x.instructor_name
           from sessions x
           join rooms b on b.id = x.room_id
           left join programs p on p.id = x.program_id
          where exists (
              select 1 from shifts sh
               where sh.staff_id = $1 and sh.zone = b.zone
                 and sh.start_at < x.end_at and sh.end_at > x.start_at)
          order by x.start_at`,
        [staffId],
      )
    ).rows;

    const events: IcsEvent[] = [
      ...shifts.map((s) => ({
        uid: `shift-${s.id}`,
        start: s.start_at,
        end: s.end_at,
        summary: `เวร ${s.zone}`,
        location: String(s.zone),
      })),
      ...sessions.map((x) => ({
        uid: `session-${x.id}`,
        start: x.start_at,
        end: x.end_at,
        summary: `${x.building} ${x.room_no}${x.program ? ` (${x.program})` : ''}${x.instructor_name ? ` ${x.instructor_name}` : ''}`,
        location: `${x.building} ${x.room_no}`,
      })),
    ];
    return new Response(buildIcs(events), { status: 200, headers: { 'content-type': 'text/calendar; charset=utf-8' } });
  };
}
