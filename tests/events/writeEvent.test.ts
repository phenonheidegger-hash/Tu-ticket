import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { writeEvent } from '../../src/events/writeEvent.js';

let pool: Pool;
let stop: () => Promise<void>;
let ticketId: string;

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});
beforeEach(async () => {
  await pool.query('truncate events, tickets, rooms restart identity cascade');
  const room = await pool.query(
    `insert into rooms (building, room_no, zone) values ('LAW', '301', 'LAW-3') returning id`,
  );
  const ticket = await pool.query(
    `insert into tickets (room_id, reporter_type, reporter_line_id, category)
     values ($1, 'internal', 'U_r', 'MIC') returning id`,
    [room.rows[0].id],
  );
  ticketId = ticket.rows[0].id;
});

test('writes an event and returns its id and database timestamp', async () => {
  const before = Date.now();
  const written = await writeEvent(pool, {
    ticketId,
    actor: 'staff:S1',
    action: 'ACCEPTED',
    payload: { note: 'ok' },
  });

  const row = (await pool.query('select actor, action, payload, at from events where id = $1', [written.id]))
    .rows[0];
  expect(row.action).toBe('ACCEPTED');
  expect(row.actor).toBe('staff:S1');
  expect(row.payload).toEqual({ note: 'ok' });
  expect(written.at).toBeInstanceOf(Date);
  expect(Math.abs(written.at.getTime() - before)).toBeLessThan(60_000);
});

test('stores assignment id when given', async () => {
  const a = await pool.query(
    `insert into staff (name, zones) values ('S1', '{LAW-3}') returning id`,
  );
  const asg = await pool.query(
    `insert into assignments (ticket_id, staff_id) values ($1, $2) returning id`,
    [ticketId, a.rows[0].id],
  );
  const written = await writeEvent(pool, {
    ticketId,
    assignmentId: asg.rows[0].id,
    actor: 'system',
    action: 'SENT',
  });
  const row = (await pool.query('select assignment_id from events where id = $1', [written.id])).rows[0];
  expect(row.assignment_id).toBe(asg.rows[0].id);
});
