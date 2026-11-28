import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { buildIcs, type IcsEvent } from '../calendar/ics.js';
import { verifyFeedToken } from '../calendar/token.js';

// GET /calendar/:staffId.ics?token=...
// The feed lists the staff member's shifts and the sessions inside those shifts
// in the same zone. A wrong or missing token gets 404, so the feed does not
// confirm that a staff id exists.
export function registerCalendar(app: FastifyInstance, db: Pool, secret: string): void {
  app.get<{ Params: { file: string }; Querystring: { token?: string } }>(
    '/calendar/:file',
    async (req, reply) => {
      const staffId = req.params.file.replace(/\.ics$/, '');
      const token = req.query.token ?? '';
      if (!verifyFeedToken(staffId, token, secret)) {
        reply.code(404);
        return { error: 'not found' };
      }

      const shifts = await db.query(
        `select id, zone, start_at, end_at from shifts where staff_id = $1`,
        [staffId],
      );
      const sessions = await db.query(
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
      );

      const events: IcsEvent[] = [
        ...shifts.rows.map((s) => ({
          uid: `shift-${s.id}`,
          start: s.start_at,
          end: s.end_at,
          summary: `เวร ${s.zone}`,
          location: String(s.zone),
        })),
        ...sessions.rows.map((x) => ({
          uid: `session-${x.id}`,
          start: x.start_at,
          end: x.end_at,
          summary: `${x.building} ${x.room_no}${x.program ? ` (${x.program})` : ''}${x.instructor_name ? ` ${x.instructor_name}` : ''}`,
          location: `${x.building} ${x.room_no}`,
        })),
      ];

      reply.type('text/calendar; charset=utf-8');
      return buildIcs(events);
    },
  );
}
