import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { scheduleReminder, sendReminder, REMINDER_JOB, CHECKLIST } from '../../src/jobs/reminder.js';
import type { Notifier, PushResult } from '../../src/line/notifier.js';

let pool: Pool;
let stop: () => Promise<void>;

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});

beforeEach(async () => {
  await pool.query(
    'truncate events, phone_views, room_visits, assignments, tickets, shifts, sessions, staff, rooms, programs restart identity cascade',
  );
});

test('scheduleReminder enqueues the job to run at the given time, measured from now', async () => {
  const send = vi.fn().mockResolvedValue('job');
  const now = new Date('2026-12-01T01:00:00Z');
  const runAt = new Date(now.getTime() + 120_000);
  await scheduleReminder({ send }, 'SESS1', 'STAFF1', runAt, now);
  expect(send).toHaveBeenCalledWith(REMINDER_JOB, { sessionId: 'SESS1', staffId: 'STAFF1' }, { startAfter: 120 });
});

test('the reminder names the room and time and lists the pre-class checks', async () => {
  const room = (await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '201', 'LAW-2') returning id`))
    .rows[0].id;
  const staff = (
    await pool.query(`insert into staff (name, zones, line_user_id) values ('A', '{LAW-2}', 'UA') returning id`)
  ).rows[0].id;
  const session = (
    await pool.query(
      `insert into sessions (room_id, start_at, end_at) values ($1, '2026-12-01T03:00:00Z', '2026-12-01T06:00:00Z') returning id`,
      [room],
    )
  ).rows[0].id;

  const pushed: { to: string; messages: any[] }[] = [];
  const notifier: Notifier = {
    push: async (to, messages): Promise<PushResult> => {
      pushed.push({ to, messages: messages as any[] });
      return { ok: true };
    },
  };

  const res = await sendReminder(pool, notifier, session, staff);
  expect(res.ok).toBe(true);
  expect(pushed[0].to).toBe('UA');
  const text: string = pushed[0].messages[0].text;
  expect(text).toContain('LAW 201');
  expect(text).toContain(CHECKLIST);
  expect(CHECKLIST).toContain('ไฟ');
  expect(CHECKLIST).toContain('แอร์');
});
