import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { dispatchNext } from '../../src/assign/engine.js';
import { handleTimeout } from '../../src/jobs/timeoutHandler.js';
import { handleStaffAction } from '../../src/line/staffActions.js';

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

beforeEach(async () => {
  await pool.query(
    'truncate events, phone_views, room_visits, assignments, tickets, shifts, staff, rooms restart identity cascade',
  );
  roomId = (await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '208', 'LAW-2') returning id`))
    .rows[0].id;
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

async function ticketWithFirst(): Promise<{ ticketId: string; a1: string }> {
  const t = await pool.query(
    `insert into tickets (room_id, reporter_type, reporter_line_id, category)
     values ($1, 'internal', 'U_r', 'AIR') returning id`,
    [roomId],
  );
  const ticketId = t.rows[0].id as string;
  const a1 = (await dispatchNext(pool, ticketId, t0))!.id;
  return { ticketId, a1 };
}

test('a double tap on accept is recorded once (Review Focus 1)', async () => {
  const { ticketId, a1 } = await ticketWithFirst();
  const input = { lineUserId: 'UA', assignmentId: a1, action: 'ACCEPT' as const, at: t0 };

  expect((await handleStaffAction(pool, {}, input)).result).toBe('OK');
  expect((await handleStaffAction(pool, {}, input)).result).toBe('ALREADY');

  const n = (await pool.query(`select count(*)::int as n from events where ticket_id = $1 and action = 'ACCEPTED'`, [ticketId]))
    .rows[0].n;
  expect(n).toBe(1);
});

test('someone else pressing accept on this assignment is refused and nothing changes', async () => {
  const { a1 } = await ticketWithFirst();
  const res = await handleStaffAction(pool, {}, { lineUserId: 'UB', assignmentId: a1, action: 'ACCEPT', at: t0 });
  expect(res.result).toBe('FORBIDDEN');
  const status = (await pool.query('select status from assignments where id = $1', [a1])).rows[0].status;
  expect(status).toBe('SENT');
});

test('accepting after the window closed and the ticket moved on reports REASSIGNED (Review Focus 2)', async () => {
  const { a1 } = await ticketWithFirst();
  expect(await handleTimeout(pool, a1, fiveMin)).toBe('REASSIGNED');

  const res = await handleStaffAction(pool, {}, { lineUserId: 'UA', assignmentId: a1, action: 'ACCEPT', at: fiveMin });
  expect(res.result).toBe('REASSIGNED');
  const status = (await pool.query('select status from assignments where id = $1', [a1])).rows[0].status;
  expect(status).toBe('TIMED_OUT');
});

test('declining passes the ticket on and calls the onDispatched hook with the substitute', async () => {
  const { a1 } = await ticketWithFirst();
  const onDispatched = vi.fn().mockResolvedValue(undefined);

  const res = await handleStaffAction(pool, { onDispatched }, {
    lineUserId: 'UA',
    assignmentId: a1,
    action: 'DECLINE',
    reason: 'UNAVAILABLE_OTHER_ROOM',
    at: t0,
  });

  expect(res.result).toBe('OK');
  const sub = (await pool.query(`select id, staff_id from assignments where parent_assignment_id = $1`, [a1])).rows[0];
  expect(sub.staff_id).toBe(staffB);
  expect(onDispatched).toHaveBeenCalledWith(sub.id);
});

test('arrive then done closes the ticket and closes the room visit', async () => {
  const { ticketId, a1 } = await ticketWithFirst();
  await handleStaffAction(pool, {}, { lineUserId: 'UA', assignmentId: a1, action: 'ACCEPT', at: t0 });

  const arrived = new Date(t0.getTime() + 10 * 60_000);
  expect((await handleStaffAction(pool, {}, { lineUserId: 'UA', assignmentId: a1, action: 'ARRIVED', at: arrived })).result)
    .toBe('OK');

  const done = new Date(t0.getTime() + 25 * 60_000);
  expect((await handleStaffAction(pool, {}, { lineUserId: 'UA', assignmentId: a1, action: 'DONE', at: done })).result)
    .toBe('OK');

  const t = (await pool.query('select status from tickets where id = $1', [ticketId])).rows[0];
  expect(t.status).toBe('CLOSED');
  const visit = (await pool.query('select arrived_at, left_at from room_visits where ticket_id = $1', [ticketId]))
    .rows[0];
  expect(visit.left_at.getTime()).toBe(done.getTime());
});

test('a late accept is honoured when the ticket was escalated and nobody else holds it (review fix 5)', async () => {
  const { ticketId, a1 } = await ticketWithFirst();
  await pool.query('delete from shifts where staff_id = $1', [staffB]);
  expect(await handleTimeout(pool, a1, fiveMin)).toBe('ESCALATED');

  const res = await handleStaffAction(pool, {}, { lineUserId: 'UA', assignmentId: a1, action: 'ACCEPT', at: fiveMin });
  expect(res.result).toBe('OK');
  const t = (await pool.query('select status from tickets where id = $1', [ticketId])).rows[0];
  expect(t.status).toBe('ACCEPTED');
});
