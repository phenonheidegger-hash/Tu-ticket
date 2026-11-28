import type { Queryable } from '../events/writeEvent.js';

export interface StaffRow {
  id: string;
  name: string;
  zones: string[];
  lineUserId: string | null;
}

// Staff who may take a ticket in `roomId` at time `at`:
// - active, and assigned to the room's zone
// - on a shift covering `at` in that zone
// - not currently ON_SITE (status ARRIVED) in a different room
// Ordered by fewest assignments sent today (Bangkok date), then name.
export async function selectCandidates(db: Queryable, roomId: string, at: Date): Promise<StaffRow[]> {
  const res = await db.query(
    `select s.id, s.name, s.zones, s.line_user_id
       from staff s
       join rooms r on r.id = $1
      where s.status = 'ACTIVE'
        and s.line_user_id is not null        -- LINE rule: never push to a missing user ID
        and s.line_blocked_at is null         -- skip staff who blocked the OA
        and r.zone = any (s.zones)
        and exists (
          select 1 from shifts sh
           where sh.staff_id = s.id and sh.zone = r.zone
             and sh.start_at <= $2 and sh.end_at > $2)
        and not exists (
          select 1 from assignments a
            join tickets t on t.id = a.ticket_id
           where a.staff_id = s.id and a.status = 'ARRIVED' and t.room_id <> $1)
      order by (
          select count(*) from assignments a
           where a.staff_id = s.id
             and (a.sent_at at time zone 'Asia/Bangkok')::date
                 = ($2::timestamptz at time zone 'Asia/Bangkok')::date
        ) asc, s.name asc`,
    [roomId, at],
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    name: r.name,
    zones: r.zones,
    lineUserId: r.line_user_id,
  }));
}
