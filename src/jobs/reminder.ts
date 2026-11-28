import type { Pool } from 'pg';
import type { JobQueue } from './queue.js';
import type { Notifier, PushResult } from '../line/notifier.js';

export const REMINDER_JOB = 'class-reminder';
export const REMINDER_LEAD_MINUTES = 30;
export const CHECKLIST = 'ตรวจก่อนเข้าเรียน: ไฟ คอม ไมค์ แอร์';

// Enqueues the reminder to run at runAt (the caller passes start minus lead time).
export async function scheduleReminder(
  queue: JobQueue,
  sessionId: string,
  staffId: string,
  runAt: Date,
  now: Date = new Date(),
): Promise<void> {
  const startAfter = Math.max(0, Math.round((runAt.getTime() - now.getTime()) / 1000));
  await queue.send(REMINDER_JOB, { sessionId, staffId }, { startAfter });
}

// Pushes the reminder text to the staff member's LINE account.
export async function sendReminder(
  db: Pool,
  notifier: Notifier,
  sessionId: string,
  staffId: string,
): Promise<PushResult> {
  const res = await db.query(
    `select b.building, b.room_no, x.start_at, st.line_user_id
       from sessions x
       join rooms b on b.id = x.room_id
       join staff st on st.id = $2
       where x.id = $1`,
    [sessionId, staffId],
  );
  if (res.rowCount === 0) return { ok: false, reason: 'OTHER' };
  const row = res.rows[0];
  const time = new Intl.DateTimeFormat('th-TH', {
    timeZone: 'Asia/Bangkok',
    hour: '2-digit',
    minute: '2-digit',
  }).format(row.start_at);
  const text = `อีก ${REMINDER_LEAD_MINUTES} นาทีมีเรียนที่ ${row.building} ${row.room_no} เวลา ${time}\n${CHECKLIST}`;
  return notifier.push(row.line_user_id, [{ type: 'text', text }]);
}
