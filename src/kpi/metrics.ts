import type { Queryable } from '../events/writeEvent.js';

export interface StaffKpi {
  accepted: number;
  done: number;
  medianResponseSec: number | null;
  medianTravelSec: number | null;
  onSiteSecByRoom: Record<string, number>;
  declinedOtherRoom: number;
  declinedOther: number;
  timedOut: number;
  timesReplaced: number;
  repliedForOthers: number;
  unclosedCount: number;
}

// All figures are computed from assignments and room_visits at read time; nothing
// is stored twice. Times are counted only for closed visits (left_at set), so a
// visit that was never closed adds no time. Ruling (Task 11): timesReplaced counts
// this staff member's assignments that a supervisor overrode (status REPLACED).
export async function staffKpi(db: Queryable, staffId: string, from: Date, to: Date): Promise<StaffKpi> {
  const a = await db.query(
    `select
       count(*) filter (where accepted_at >= $2 and accepted_at < $3)::int as accepted,
       count(*) filter (where done_at >= $2 and done_at < $3)::int as done,
       (percentile_cont(0.5) within group (order by extract(epoch from accepted_at - sent_at))
          filter (where accepted_at >= $2 and accepted_at < $3 and sent_at is not null))::float8 as median_response,
       (percentile_cont(0.5) within group (order by extract(epoch from arrived_at - accepted_at))
          filter (where arrived_at >= $2 and arrived_at < $3 and accepted_at is not null))::float8 as median_travel,
       count(*) filter (where status = 'DECLINED' and decline_reason = 'UNAVAILABLE_OTHER_ROOM'
                          and sent_at >= $2 and sent_at < $3)::int as declined_other_room,
       count(*) filter (where status = 'DECLINED' and decline_reason = 'UNAVAILABLE_OTHER'
                          and sent_at >= $2 and sent_at < $3)::int as declined_other,
       count(*) filter (where status = 'TIMED_OUT' and sent_at >= $2 and sent_at < $3)::int as timed_out,
       count(*) filter (where status = 'REPLACED' and sent_at >= $2 and sent_at < $3)::int as times_replaced,
       count(*) filter (where parent_assignment_id is not null and sent_at >= $2 and sent_at < $3)::int as replied_for_others,
       count(*) filter (where arrived_at >= $2 and arrived_at < $3 and done_at is null
                          and arrived_at <= $3::timestamptz - interval '24 hours')::int as unclosed
     from assignments
     where staff_id = $1`,
    [staffId, from, to],
  );
  const r = a.rows[0];

  const v = await db.query(
    `select r.room_no, sum(extract(epoch from (v.left_at - v.arrived_at)))::float8 as sec
       from room_visits v join rooms r on r.id = v.room_id
      where v.staff_id = $1 and v.arrived_at >= $2 and v.arrived_at < $3 and v.left_at is not null
      group by r.room_no`,
    [staffId, from, to],
  );
  const onSiteSecByRoom: Record<string, number> = {};
  for (const row of v.rows) onSiteSecByRoom[row.room_no] = Number(row.sec);

  return {
    accepted: r.accepted,
    done: r.done,
    medianResponseSec: r.median_response === null ? null : Number(r.median_response),
    medianTravelSec: r.median_travel === null ? null : Number(r.median_travel),
    onSiteSecByRoom,
    declinedOtherRoom: r.declined_other_room,
    declinedOther: r.declined_other,
    timedOut: r.timed_out,
    timesReplaced: r.times_replaced,
    repliedForOthers: r.replied_for_others,
    unclosedCount: r.unclosed,
  };
}

// Work this staff member closed in [from, to), per category of the ticket.
// Tickets from before round 2 have free-text categories; they count as "other".
export async function doneByCategory(
  db: Queryable,
  staffId: string,
  from: Date,
  to: Date,
): Promise<{ label: string; count: number }[]> {
  const rows = (
    await db.query(
      `select coalesce(c.label, o.label) as label, min(coalesce(c.sort_order, o.sort_order)) as sort, count(*)::int as n
         from assignments a
         join tickets t on t.id = a.ticket_id
         left join categories c on c.code = t.category
         cross join (select label, sort_order from categories where code = 'other') o
        where a.staff_id = $1 and a.done_at >= $2 and a.done_at < $3
        group by 1
        order by sort, label`,
      [staffId, from, to],
    )
  ).rows;
  return rows.map((r) => ({ label: r.label, count: r.n }));
}
