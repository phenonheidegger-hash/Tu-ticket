import { createHash } from 'node:crypto';
import type { LineDeps } from '../line/dispatcher.js';

export const MORNING_SUMMARY_HOUR = 7;
export const CHECKLIST = 'ตรวจก่อนเข้าเรียน: ไฟ คอม ไมค์ แอร์';

// Thailand has no daylight saving, so Bangkok wall-clock time is UTC+7.
const BKK_OFFSET_MS = 7 * 3600_000;
const bkk = (d: Date) => new Date(d.getTime() + BKK_OFFSET_MS);
const bkkDate = (d: Date) => bkk(d).toISOString().slice(0, 10);
const bkkHHMM = (d: Date) => bkk(d).toISOString().slice(11, 16);

// Same key for the same staff member and day, so a push whose response was lost
// and is sent again cannot reach the person twice (LINE X-Line-Retry-Key).
function summaryRetryKey(staffId: string, date: string): string {
  const h = createHash('sha256').update(`summary:${staffId}:${date}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

// From 07:00 Bangkok time, each active staff member who can receive LINE messages,
// has a shift today, and has classes in their zone during that shift, gets one
// message for the day. A row in daily_summaries_sent is claimed before the push
// (so overlapping ticks send once) and released if the push fails (so the next
// tick tries again). Returns how many summaries were delivered.
export async function sendMorningSummaries(deps: LineDeps, now: Date): Promise<number> {
  if (bkk(now).getUTCHours() < MORNING_SUMMARY_HOUR) return 0;
  const date = bkkDate(now);

  const rows = (
    await deps.db.query(
      `with day as (
         select ($1::date)::timestamp at time zone 'Asia/Bangkok' as d0,
                (($1::date) + 1)::timestamp at time zone 'Asia/Bangkok' as d1)
       select distinct st.id as staff_id, st.line_user_id, x.id as session_id,
              x.start_at, x.end_at, r.building, r.room_no
         from staff st
         join shifts sh on sh.staff_id = st.id
         join day on sh.start_at < day.d1 and sh.end_at > day.d0
         join rooms r on r.zone = sh.zone
         join sessions x on x.room_id = r.id
                        and x.start_at < sh.end_at and x.end_at > sh.start_at
                        and x.start_at >= day.d0 and x.start_at < day.d1
        where st.status = 'ACTIVE' and st.line_user_id is not null and st.line_blocked_at is null
          and not exists (select 1 from daily_summaries_sent d where d.staff_id = st.id and d.summary_date = $1::date)
        order by st.id, x.start_at`,
      [date],
    )
  ).rows;

  const byStaff = new Map<string, { lineUserId: string; lines: string[] }>();
  for (const r of rows) {
    const key = String(r.staff_id);
    if (!byStaff.has(key)) byStaff.set(key, { lineUserId: r.line_user_id, lines: [] });
    byStaff.get(key)!.lines.push(`${bkkHHMM(r.start_at)}–${bkkHHMM(r.end_at)} ${r.building} ${r.room_no}`);
  }

  const thaiDate = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'long' }).format(now);
  let sent = 0;
  for (const [staffId, s] of byStaff) {
    const claimed = await deps.db.query(
      `insert into daily_summaries_sent (staff_id, summary_date) values ($1, $2::date)
       on conflict do nothing returning staff_id`,
      [staffId, date],
    );
    if (claimed.rowCount === 0) continue; // another tick has it

    const text = [
      `สรุปวันนี้ (${thaiDate})`,
      ...s.lines,
      CHECKLIST,
      `ดูปฏิทิน: ${deps.baseUrl ?? ''}/admin/calendar`,
    ].join('\n');
    const res = await deps.notifier.push(s.lineUserId, [{ type: 'text', text }], {
      retryKey: summaryRetryKey(staffId, date),
    });
    if (res.ok) {
      sent++;
    } else if (res.reason === 'OTHER') {
      // The notifier already retried 5xx/network errors; release the claim so the
      // next tick tries again. Quota and not-a-friend will not fix themselves today,
      // so the claim stays and the day is skipped.
      await deps.db.query(`delete from daily_summaries_sent where staff_id = $1 and summary_date = $2::date`, [
        staffId,
        date,
      ]);
    }
  }
  return sent;
}
