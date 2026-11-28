import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { sweepReminders } from '../../src/jobs/worker.js';
import { REMINDER_JOB } from '../../src/jobs/reminder.js';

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

test('the sweep queues one reminder per on-shift staff member for sessions starting in 25 to 30 minutes', async () => {
  const now = new Date('2026-12-01T02:00:00Z');
  const room = (await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '207', 'LAW-2') returning id`))
    .rows[0].id;
  const staff = (await pool.query(`insert into staff (name, zones) values ('A', '{LAW-2}') returning id`)).rows[0].id;
  await pool.query(
    `insert into shifts (staff_id, zone, start_at, end_at) values ($1, 'LAW-2', '2026-12-01T01:00:00Z', '2026-12-01T05:00:00Z')`,
    [staff],
  );
  // starts at +27 min: in the window
  const inWindow = (
    await pool.query(
      `insert into sessions (room_id, start_at, end_at) values ($1, '2026-12-01T02:27:00Z', '2026-12-01T04:00:00Z') returning id`,
      [room],
    )
  ).rows[0].id;
  // starts at +60 min: not in the window
  await pool.query(
    `insert into sessions (room_id, start_at, end_at) values ($1, '2026-12-01T03:00:00Z', '2026-12-01T04:00:00Z')`,
    [room],
  );

  const send = vi.fn().mockResolvedValue('job');
  const n = await sweepReminders(pool, { send }, now);

  expect(n).toBe(1);
  expect(send).toHaveBeenCalledWith(
    REMINDER_JOB,
    { sessionId: String(inWindow), staffId: String(staff) },
    { singletonKey: `reminder:${inWindow}:${staff}` },
  );
});
