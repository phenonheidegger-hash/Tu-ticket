import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { Pool } from 'pg';
import type { FastifyInstance } from 'fastify';
import { startTestDb } from '../helpers/testDb.js';
import { buildAdminApp } from '../../src/admin/app.js';

let pool: Pool;
let stop: () => Promise<void>;
let app: FastifyInstance;
const onAssigned = vi.fn().mockResolvedValue(undefined);

let staffS1: string;
let staffS2: string;
let roomId: string;
let ticketId: string;
let closedTicketId: string;

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
  app = await buildAdminApp({
    db: pool,
    onAssigned,
    resolveUser: async (req) => {
      const role = req.headers['x-test-role'];
      if (typeof role !== 'string') return null;
      return { id: String(req.headers['x-test-user'] ?? 'u1'), name: 'tester', role: role as any };
    },
  });
});
afterAll(async () => {
  await app.close();
  await stop();
});

beforeEach(async () => {
  onAssigned.mockClear();
  await pool.query(
    'truncate events, phone_views, room_visits, assignments, tickets, shifts, staff, rooms, sessions, external_presenters, import_batches, programs restart identity cascade',
  );
  roomId = (await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '301', 'LAW-3') returning id`))
    .rows[0].id;
  staffS1 = (
    await pool.query(
      `insert into staff (name, phone, zones) values ('Somchai', '0812345678', '{LAW-3}') returning id`,
    )
  ).rows[0].id;
  staffS2 = (await pool.query(`insert into staff (name, zones) values ('Malee', '{LAW-3}') returning id`)).rows[0].id;

  ticketId = (
    await pool.query(
      `insert into tickets (room_id, reporter_type, reporter_line_id, category, status)
       values ($1, 'internal', 'U_r', 'AIR_OPEN', 'NOTIFIED') returning id`,
      [roomId],
    )
  ).rows[0].id;
  await pool.query(`insert into assignments (ticket_id, staff_id, status) values ($1, $2, 'SENT')`, [
    ticketId,
    staffS1,
  ]);
  closedTicketId = (
    await pool.query(
      `insert into tickets (room_id, reporter_type, reporter_line_id, category, status)
       values ($1, 'internal', 'U_r', 'CLOSED_ONE', 'CLOSED') returning id`,
      [roomId],
    )
  ).rows[0].id;
});

test('phone numbers are refused to a staff role (403) and not logged', async () => {
  const res = await app.inject({
    method: 'GET',
    url: `/api/staff/${staffS1}/phone`,
    headers: { 'x-test-role': 'staff', 'x-test-user': 'S2user' },
  });
  expect(res.statusCode).toBe(403);
  const n = (await pool.query('select count(*)::int as n from phone_views')).rows[0].n;
  expect(n).toBe(0);
});

test('a coordinator gets the phone and the view is logged once', async () => {
  const res = await app.inject({
    method: 'GET',
    url: `/api/staff/${staffS1}/phone`,
    headers: { 'x-test-role': 'coordinator', 'x-test-user': 'coord1' },
  });
  expect(res.statusCode).toBe(200);
  expect(res.json().phone).toBe('0812345678');
  const views = (await pool.query('select viewer, staff_id from phone_views')).rows;
  expect(views).toHaveLength(1);
  expect(views[0].viewer).toBe('coord1');
  expect(views[0].staff_id).toBe(staffS1);
});

test('a missing sign-in gets 401 for the phone endpoint', async () => {
  const res = await app.inject({ method: 'GET', url: `/api/staff/${staffS1}/phone` });
  expect(res.statusCode).toBe(401);
});

test('the live board lists open tickets with the current assignee and hides closed ones', async () => {
  const res = await app.inject({
    method: 'GET',
    url: '/admin/live',
    headers: { 'x-test-role': 'coordinator' },
  });
  expect(res.statusCode).toBe(200);
  expect(res.body).toContain('LAW 301');
  expect(res.body).toContain('AIR_OPEN');
  expect(res.body).toContain('Somchai');
  expect(res.body).not.toContain('CLOSED_ONE');
});

test('a shift supervisor overrides a ticket to another staff member and the card hook is called', async () => {
  const res = await app.inject({
    method: 'POST',
    url: `/api/tickets/${ticketId}/override`,
    headers: { 'x-test-role': 'shift_supervisor', 'x-test-user': 'sup1' },
    payload: { staffId: staffS2 },
  });
  expect(res.statusCode).toBe(200);
  const sent = (
    await pool.query(`select staff_id, status from assignments where ticket_id = $1 and status = 'SENT'`, [ticketId])
  ).rows;
  expect(sent).toHaveLength(1);
  expect(sent[0].staff_id).toBe(staffS2);
  expect(onAssigned).toHaveBeenCalledWith(res.json().assignmentId);
});

test('a staff role cannot override (403)', async () => {
  const res = await app.inject({
    method: 'POST',
    url: `/api/tickets/${ticketId}/override`,
    headers: { 'x-test-role': 'staff' },
    payload: { staffId: staffS2 },
  });
  expect(res.statusCode).toBe(403);
});
