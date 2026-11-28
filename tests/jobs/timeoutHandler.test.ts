import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { dispatchNext } from '../../src/assign/engine.js';
import { handleTimeout } from '../../src/jobs/timeoutHandler.js';
import { scheduleTimeout, type JobQueue } from '../../src/jobs/queue.js';
import { timeoutMinutes } from '../../src/settings.js';

let pool: Pool;
let stop: () => Promise<void>;

const t0 = new Date('2026-12-01T02:00:00Z');
const fiveMin = new Date(t0.getTime() + 5 * 60_000);
let roomId: string;
let staffA: string;
let staffB: string;

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});

async function newTicket(): Promise<string> {
  const t = await pool.query(
    `insert into tickets (room_id, reporter_type, reporter_line_id, category)
     values ($1, 'internal', 'U_r', 'AIR') returning id`,
    [roomId],
  );
  return t.rows[0].id;
}

beforeEach(async () => {
  await pool.query(
    'truncate events, phone_views, room_visits, assignments, tickets, shifts, staff, rooms restart identity cascade',
  );
  roomId = (
    await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '204', 'LAW-2') returning id`)
  ).rows[0].id;
  const mk = async (name: string, line: string) =>
    (
      await pool.query(
        `insert into staff (name, zones, line_user_id) values ($1, '{LAW-2}', $2) returning id`,
        [name, line],
      )
    ).rows[0].id as string;
  staffA = await mk('A', 'UA');
  staffB = await mk('B', 'UB');
  await pool.query(
    `insert into shifts (staff_id, zone, start_at, end_at) values
       ($1, 'LAW-2', '2026-12-01T01:00:00Z', '2026-12-01T05:00:00Z'),
       ($2, 'LAW-2', '2026-12-01T01:00:00Z', '2026-12-01T05:00:00Z')`,
    [staffA, staffB],
  );
});

test('an accepted assignment is not reassigned when its timer fires', async () => {
  const ticketId = await newTicket();
  const a1 = (await dispatchNext(pool, ticketId, t0))!;
  await pool.query(`update assignments set status = 'ACCEPTED', accepted_at = now() where id = $1`, [a1.id]);

  expect(await handleTimeout(pool, a1.id, fiveMin)).toBe('NOOP');
  const count = (await pool.query('select count(*)::int as n from assignments where ticket_id = $1', [ticketId]))
    .rows[0].n;
  expect(count).toBe(1);
});

test('an unanswered assignment times out and passes to the next staff', async () => {
  const ticketId = await newTicket();
  const a1 = (await dispatchNext(pool, ticketId, t0))!;

  expect(await handleTimeout(pool, a1.id, fiveMin)).toBe('REASSIGNED');

  const timedOut = (await pool.query('select status from assignments where id = $1', [a1.id])).rows[0];
  expect(timedOut.status).toBe('TIMED_OUT');
  const next = (
    await pool.query(`select staff_id, parent_assignment_id from assignments where ticket_id = $1 and id <> $2`, [
      ticketId,
      a1.id,
    ])
  ).rows[0];
  expect(next.staff_id).toBe(staffB);
  expect(next.parent_assignment_id).toBe(a1.id);
});

test('a second timer for the same assignment is a no-op', async () => {
  const ticketId = await newTicket();
  const a1 = (await dispatchNext(pool, ticketId, t0))!;
  await handleTimeout(pool, a1.id, fiveMin);
  expect(await handleTimeout(pool, a1.id, fiveMin)).toBe('NOOP');
});

test('timeout minutes default to 5 for both urgency levels', () => {
  expect(timeoutMinutes('normal')).toBe(5);
  expect(timeoutMinutes('urgent')).toBe(5);
});

test('scheduleTimeout enqueues a delayed job with the timeout in seconds', async () => {
  const send = vi.fn().mockResolvedValue('job-1');
  const queue: JobQueue = { send };
  await scheduleTimeout(queue, 'T1', 'A1', 5);
  expect(send).toHaveBeenCalledWith(
    'assignment-timeout',
    { ticketId: 'T1', assignmentId: 'A1' },
    { startAfter: 300 },
  );
});
