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
    description: 'แอร์ไม่เย็น',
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
    description: 'แอร์ไม่เย็น',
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
    description: 'แอร์ไม่เย็น',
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
    description: 'ไฟดับ',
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
    description: 'แอร์ไม่เย็น',
    urgency: 'normal',
    today,
  });
  expect(res.kind).toBe('TICKET');
});

// Round 2: one open ticket per room and category; later reports become notes.
const report = (over: Partial<Parameters<typeof handleReport>[1]> = {}) =>
  handleReport(pool, {
    reporterLineId: 'U_student',
    roomId: otherRoomId,
    category: 'internet',
    description: 'เน็ตหลุด',
    urgency: 'normal',
    today,
    ...over,
  });
const count = async (table: string) => (await pool.query(`select count(*)::int as n from ${table}`)).rows[0].n;

test('a second report for the same room and category while the first is open adds a note, not a ticket', async () => {
  const first = await report();
  const second = await report({ reporterLineId: 'U_other', description: 'wifi ไม่ขึ้น' });
  if (first.kind !== 'TICKET' || second.kind !== 'DUPLICATE') throw new Error(`kinds ${first.kind} ${second.kind}`);
  expect(second.ticketId).toBe(first.ticketId);
  expect(await count('tickets')).toBe(1);
  const notes = (await pool.query('select text from ticket_notes')).rows.map((r) => r.text);
  expect(notes.sort()).toEqual(['wifi ไม่ขึ้น', 'เน็ตหลุด'].sort());
});

test('two reports at the same moment create one ticket (Review Focus 1)', async () => {
  const [a, b] = await Promise.all([report(), report({ reporterLineId: 'U_other' })]);
  expect([a.kind, b.kind].sort()).toEqual(['DUPLICATE', 'TICKET']);
  expect(await count('tickets')).toBe(1);
  expect(await count('ticket_notes')).toBe(2);
});

test('a report after the earlier ticket is RESOLVED opens a new ticket', async () => {
  const first = await report();
  if (first.kind !== 'TICKET') throw new Error('ticket');
  await pool.query(`update tickets set status = 'RESOLVED' where id = $1`, [first.ticketId]);
  expect((await report()).kind).toBe('TICKET');
  expect(await count('tickets')).toBe(2);
});

test('a different category in the same room opens its own ticket', async () => {
  await report();
  expect((await report({ category: 'computer' })).kind).toBe('TICKET');
  expect(await count('tickets')).toBe(2);
});

test('a presenter outside their room is rejected before any note is written', async () => {
  const res = await report({ reporterLineId: 'U_guest' });
  expect(res.kind).toBe('REJECTED');
  expect(await count('ticket_notes')).toBe(0);
});

test('the note keeps the chat message id so unsend can find it', async () => {
  await report({ lineMessageId: 'M1' });
  expect((await pool.query('select line_message_id from ticket_notes')).rows[0].line_message_id).toBe('M1');
});

test("a suspended presenter's report is rejected", async () => {
  await pool.query(`update external_presenters set status = 'SUSPENDED' where line_user_id = 'U_guest'`);
  const res = await report({ reporterLineId: 'U_guest', roomId });
  expect(res.kind).toBe('REJECTED');
  expect(await count('tickets')).toBe(0);
});

test('an urgent report merged into an open normal ticket makes the ticket urgent', async () => {
  const first = await report();
  await report({ reporterLineId: 'U_other', urgency: 'urgent' });
  if (first.kind !== 'TICKET') throw new Error('ticket');
  expect((await pool.query('select urgency from tickets where id = $1', [first.ticketId])).rows[0].urgency).toBe('urgent');
  await report({ reporterLineId: 'U_third', urgency: 'normal' });
  expect((await pool.query('select urgency from tickets where id = $1', [first.ticketId])).rows[0].urgency).toBe('urgent');
});
