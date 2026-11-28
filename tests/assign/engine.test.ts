import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { selectCandidates } from '../../src/assign/candidates.js';
import { dispatchNext, overrideAssign } from '../../src/assign/engine.js';
import { writeEvent } from '../../src/events/writeEvent.js';

let pool: Pool;
let stop: () => Promise<void>;

const t0 = new Date('2026-12-01T02:00:00Z'); // 09:00 Bangkok, inside the shift below
let roomId: string;
let staffA: string;
let staffB: string;
let staffC: string; // shift does not cover t0
let ticketId: string;

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});

async function declineAssignment(db: Pool, assignmentId: string): Promise<void> {
  const row = await db.query('select ticket_id from assignments where id = $1', [assignmentId]);
  await db.query(
    `update assignments set status = 'DECLINED', decline_reason = 'UNAVAILABLE_OTHER' where id = $1`,
    [assignmentId],
  );
  await writeEvent(db, {
    ticketId: row.rows[0].ticket_id,
    assignmentId,
    actor: 'test',
    action: 'DECLINED',
  });
}

beforeEach(async () => {
  await pool.query(
    'truncate events, phone_views, room_visits, assignments, tickets, shifts, staff, rooms, sessions, external_presenters, import_batches, programs restart identity cascade',
  );
  const room = await pool.query(
    `insert into rooms (building, room_no, zone) values ('LAW', '202', 'LAW-2') returning id`,
  );
  roomId = room.rows[0].id;

  const mk = async (name: string, line: string) =>
    (
      await pool.query(
        `insert into staff (name, zones, line_user_id) values ($1, '{LAW-2}', $2) returning id`,
        [name, line],
      )
    ).rows[0].id as string;
  staffA = await mk('A', 'UA');
  staffB = await mk('B', 'UB');
  staffC = await mk('C', 'UC');

  await pool.query(
    `insert into shifts (staff_id, zone, start_at, end_at) values
       ($1, 'LAW-2', '2026-12-01T01:00:00Z', '2026-12-01T05:00:00Z'),
       ($2, 'LAW-2', '2026-12-01T01:00:00Z', '2026-12-01T05:00:00Z'),
       ($3, 'LAW-2', '2026-12-01T06:00:00Z', '2026-12-01T08:00:00Z')`,
    [staffA, staffB, staffC],
  );

  const ticket = await pool.query(
    `insert into tickets (room_id, reporter_type, reporter_line_id, category)
     values ($1, 'internal', 'U_r', 'AIR') returning id`,
    [roomId],
  );
  ticketId = ticket.rows[0].id;
});

test('falls back to the next staff and escalates when nobody is left', async () => {
  const a1 = await dispatchNext(pool, ticketId, t0);
  expect(a1).not.toBeNull();
  expect(a1!.staffId).toBe(staffA);

  await declineAssignment(pool, a1!.id);

  const a2 = await dispatchNext(pool, ticketId, t0);
  expect(a2!.staffId).toBe(staffB);
  expect(a2!.parentAssignmentId).toBe(a1!.id);

  await declineAssignment(pool, a2!.id);
  expect(await dispatchNext(pool, ticketId, t0)).toBeNull();

  const status = (await pool.query('select status from tickets where id = $1', [ticketId])).rows[0];
  expect(status.status).toBe('ESCALATED');
});

test('candidates exclude staff whose shift does not cover the time', async () => {
  const ids = (await selectCandidates(pool, roomId, t0)).map((s) => s.id);
  expect(ids).toContain(staffA);
  expect(ids).toContain(staffB);
  expect(ids).not.toContain(staffC);
});

test('candidates exclude staff currently on site in another room', async () => {
  const otherRoom = (
    await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '203', 'LAW-2') returning id`)
  ).rows[0].id;
  const otherTicket = (
    await pool.query(
      `insert into tickets (room_id, reporter_type, reporter_line_id, category)
       values ($1, 'internal', 'U_r', 'MIC') returning id`,
      [otherRoom],
    )
  ).rows[0].id;
  await pool.query(
    `insert into assignments (ticket_id, staff_id, status) values ($1, $2, 'ARRIVED')`,
    [otherTicket, staffA],
  );
  const ids = (await selectCandidates(pool, roomId, t0)).map((s) => s.id);
  expect(ids).not.toContain(staffA);
  expect(ids).toContain(staffB);
});

test('supervisor override reassigns an escalated ticket and logs it', async () => {
  const a1 = await dispatchNext(pool, ticketId, t0);
  await declineAssignment(pool, a1!.id);
  const a2 = await dispatchNext(pool, ticketId, t0);
  await declineAssignment(pool, a2!.id);
  expect(await dispatchNext(pool, ticketId, t0)).toBeNull();

  const forced = await overrideAssign(pool, ticketId, staffB, 'supervisor1');
  expect(forced.staffId).toBe(staffB);

  const ticket = (await pool.query('select status from tickets where id = $1', [ticketId])).rows[0];
  expect(ticket.status).toBe('NOTIFIED');

  const ev = await pool.query(
    `select actor from events where ticket_id = $1 and action = 'OVERRIDE'`,
    [ticketId],
  );
  expect(ev.rows[0].actor).toBe('supervisor1');
});

test('a supervisor can take a ticket back from a staff member who accepted but has not arrived (review fix 8)', async () => {
  const a1 = (await dispatchNext(pool, ticketId, t0))!;
  await pool.query(`update assignments set status = 'ACCEPTED', accepted_at = now() where id = $1`, [a1.id]);
  await pool.query(`update tickets set status = 'ACCEPTED' where id = $1`, [ticketId]);

  const forced = await overrideAssign(pool, ticketId, staffB, 'supervisor1');
  expect(forced.staffId).toBe(staffB);
  const old = (await pool.query('select status from assignments where id = $1', [a1.id])).rows[0];
  expect(old.status).toBe('REPLACED');
  const t = (await pool.query('select status from tickets where id = $1', [ticketId])).rows[0];
  expect(t.status).toBe('NOTIFIED');
});

test('a supervisor cannot take a ticket from someone already on site (review fix 8)', async () => {
  const a1 = (await dispatchNext(pool, ticketId, t0))!;
  await pool.query(`update assignments set status = 'ARRIVED', arrived_at = now() where id = $1`, [a1.id]);
  await pool.query(`update tickets set status = 'ON_SITE' where id = $1`, [ticketId]);
  await expect(overrideAssign(pool, ticketId, staffB, 'supervisor1')).rejects.toThrow(/ON_SITE/);
});

test('candidates exclude staff with no LINE account or who blocked the OA (LINE rule)', async () => {
  await pool.query(`update staff set line_blocked_at = now() where id = $1`, [staffA]);
  await pool.query(`update staff set line_user_id = null where id = $1`, [staffB]);
  const ids = (await selectCandidates(pool, roomId, t0)).map((s) => s.id);
  expect(ids).not.toContain(staffA);
  expect(ids).not.toContain(staffB);
});
