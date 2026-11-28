import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { createTicketFromReport, handleReport } from '../../src/line/reportFlow.js';

let pool: Pool;
let stop: () => Promise<void>;

const today = new Date('2026-12-01T03:00:00Z');
let roomId: string;
let otherRoomId: string;
let ownSessionId: string;

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});

beforeEach(async () => {
  await pool.query(
    'truncate events, phone_views, room_visits, assignments, tickets, sessions, external_presenters, import_batches, shifts, staff, rooms, programs restart identity cascade',
  );
  roomId = (await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '206', 'LAW-2') returning id`))
    .rows[0].id;
  otherRoomId = (await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '207', 'LAW-2') returning id`))
    .rows[0].id;
  const presenter = (
    await pool.query(
      `insert into external_presenters (name, line_user_id, status) values ('Guest', 'U_guest', 'APPROVED') returning id`,
    )
  ).rows[0].id;
  await pool.query(
    `insert into external_presenters (name, line_user_id, status) values ('Pending', 'U_pending', 'PENDING')`,
  );
  ownSessionId = (
    await pool.query(
      `insert into sessions (room_id, start_at, end_at, instructor_name, external_presenter_id)
       values ($1, '2026-12-01T05:00:00Z', '2026-12-01T08:00:00Z', 'Guest', $2) returning id`,
      [roomId, presenter],
    )
  ).rows[0].id;
});

test('createTicketFromReport stores the ticket with its reporter type', async () => {
  const { ticketId } = await createTicketFromReport(pool, {
    reporterLineId: 'U_student',
    roomId,
    category: 'MIC',
    urgency: 'normal',
    reporterType: 'internal',
  });
  const row = (await pool.query('select reporter_type, status from tickets where id = $1', [ticketId])).rows[0];
  expect(row.reporter_type).toBe('internal');
  expect(row.status).toBe('NEW');
});

test('an approved presenter reporting their own room gets a ticket', async () => {
  const res = await handleReport(pool, {
    reporterLineId: 'U_guest',
    roomId,
    sessionId: ownSessionId,
    category: 'AIR',
    urgency: 'urgent',
    today,
  });
  expect(res.kind).toBe('TICKET');
  if (res.kind !== 'TICKET') throw new Error('expected a ticket');
  const row = (await pool.query('select reporter_type from tickets where id = $1', [res.ticketId])).rows[0];
  expect(row.reporter_type).toBe('external');
});

test('an approved presenter reporting another room is refused with a Thai reason and no ticket', async () => {
  const res = await handleReport(pool, {
    reporterLineId: 'U_guest',
    roomId: otherRoomId,
    sessionId: ownSessionId,
    category: 'AIR',
    urgency: 'normal',
    today,
  });
  expect(res.kind).toBe('REJECTED');
  if (res.kind === 'REJECTED') expect(res.message).toContain('ห้องและคาบ');
  const n = (await pool.query('select count(*)::int as n from tickets')).rows[0].n;
  expect(n).toBe(0);
});

test('a pending presenter is refused until an admin approves them', async () => {
  const res = await handleReport(pool, {
    reporterLineId: 'U_pending',
    roomId,
    sessionId: ownSessionId,
    category: 'AIR',
    urgency: 'normal',
    today,
  });
  expect(res.kind).toBe('REJECTED');
  if (res.kind === 'REJECTED') expect(res.message).toContain('รอการอนุมัติ');
});

test('an unregistered LINE user is treated as an internal reporter (students and staff)', async () => {
  const res = await handleReport(pool, {
    reporterLineId: 'U_student_new',
    roomId: otherRoomId,
    category: 'LIGHT',
    urgency: 'normal',
    today,
  });
  expect(res.kind).toBe('TICKET');
});

test('an approved presenter reporting their own room today needs no session id (review fix 3)', async () => {
  const res = await handleReport(pool, {
    reporterLineId: 'U_guest',
    roomId,
    category: 'AIR',
    urgency: 'normal',
    today,
  });
  expect(res.kind).toBe('TICKET');
});
