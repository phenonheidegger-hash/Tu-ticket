import type { Queryable } from '../events/writeEvent.js';

export type CalendarFilter = {
  from: Date;
  to: Date;
  building?: string;
  zone?: string;
  roomId?: string;
  programCode?: string;
  onlyStaffId?: string; // staff role: their own shifts only, no classes
};

export type CalendarData = {
  sessions: {
    id: string;
    roomId: string;
    roomLabel: string;
    zone: string;
    start: Date;
    end: Date;
    programCode: string | null;
    instructor: string | null;
    title: string | null;
    ticketCount: number;
  }[];
  shifts: { id: string; staffId: string; staffName: string; zone: string; start: Date; end: Date }[];
  gaps: { sessionId: string; zone: string }[];
};

// Classes and duty shifts overlapping [from, to). A "gap" is a class with no shift
// in its zone overlapping it at any point, shown as a warning on the calendar.
export async function calendarData(db: Queryable, f: CalendarFilter): Promise<CalendarData> {
  const sessions = f.onlyStaffId
    ? []
    : (
        await db.query(
          `select x.id, x.room_id, b.code as label, b.zone, x.start_at, x.end_at,
                  p.code as program, x.instructor_name, x.title,
                  (select count(*)::int from tickets t
                    where t.room_id = x.room_id and t.created_at >= x.start_at and t.created_at < x.end_at) as tickets,
                  exists (select 1 from shifts sh
                           where sh.zone = b.zone and sh.start_at < x.end_at and sh.end_at > x.start_at) as covered
             from sessions x
             join rooms b on b.id = x.room_id
             left join programs p on p.id = x.program_id
            where x.start_at < $2 and x.end_at > $1
              and ($3::text is null or b.building = $3)
              and ($4::text is null or b.zone = $4)
              and ($5::text is null or x.room_id::text = $5)
              and ($6::text is null or p.code = $6)
            order by x.start_at, label`,
          [f.from, f.to, f.building ?? null, f.zone ?? null, f.roomId ?? null, f.programCode ?? null],
        )
      ).rows;

  const shifts = (
    await db.query(
      `select sh.id, sh.staff_id, s.name, sh.zone, sh.start_at, sh.end_at
         from shifts sh join staff s on s.id = sh.staff_id
        where sh.start_at < $2 and sh.end_at > $1
          and ($3::text is null or sh.zone = $3)
          and ($4::text is null or sh.staff_id::text = $4)
        order by sh.start_at, s.name`,
      [f.from, f.to, f.zone ?? null, f.onlyStaffId ?? null],
    )
  ).rows;

  return {
    sessions: sessions.map((r) => ({
      id: String(r.id),
      roomId: String(r.room_id),
      roomLabel: r.label,
      zone: r.zone,
      start: r.start_at,
      end: r.end_at,
      programCode: r.program ?? null,
      instructor: r.instructor_name ?? null,
      title: r.title ?? null,
      ticketCount: r.tickets,
    })),
    shifts: shifts.map((r) => ({
      id: String(r.id),
      staffId: String(r.staff_id),
      staffName: r.name,
      zone: r.zone,
      start: r.start_at,
      end: r.end_at,
    })),
    gaps: sessions.filter((r) => !r.covered).map((r) => ({ sessionId: String(r.id), zone: r.zone })),
  };
}
