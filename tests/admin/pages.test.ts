import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { navFor, pageAccess } from '../../src/admin/pageAccess.js';
import { onDutyNow, openTickets } from '../../src/admin/boards.js';
import { ticketSummary } from '../../src/reports/categories.js';

test('without a signed-in user every admin page sends you to LINE Login', () => {
  expect(pageAccess(null, '/admin')).toBe('LOGIN');
  expect(pageAccess(null, '/admin/me')).toBe('LOGIN');
});

test('role staff is sent from /admin to /admin/me, and may open the calendar and their own KPI', () => {
  const staff = { id: 's', name: 'S', role: 'staff' as const };
  expect(pageAccess(staff, '/admin')).toBe('ME');
  expect(pageAccess(staff, '/admin/me')).toBe('OK');
  expect(pageAccess(staff, '/admin/calendar')).toBe('OK');
  expect(pageAccess(staff, '/admin/staff')).toBe('FORBIDDEN');
});

test('the coordinator menu has presenters but no staff or import entries; the admin menu has them all', () => {
  const coord = navFor('coordinator').map((n) => n.label);
  expect(coord).toContain('งานที่เปิดอยู่');
  expect(coord).toContain('ปฏิทิน');
  expect(coord).not.toContain('เจ้าหน้าที่');
  expect(coord).toContain('วิทยากร'); // round 2: coordinators register presenters
  expect(coord).not.toContain('นำเข้าตารางเรียน');
  expect(navFor('admin').map((n) => n.href)).toEqual([
    '/admin/calendar', '/admin', '/admin/on-duty', '/admin/rooms', '/admin/staff',
    '/admin/shifts', '/admin/presenters', '/admin/categories', '/admin/import', '/admin/me',
  ]);
  for (const n of navFor('coordinator')) expect(pageAccess({ id: 'c', name: 'C', role: 'coordinator' }, n.href)).toBe('OK');
});

// Data behind the live board and the on-duty page (ported from the Fastify pages).
let pool: Pool;
let stop: () => Promise<void>;
beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});
beforeEach(async () => {
  await pool.query('truncate events, assignments, tickets, shifts, staff, rooms restart identity cascade');
});

test('open tickets list the current assignee and leave out closed ones', async () => {
  const room = (await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '301', 'LAW-3') returning id`)).rows[0].id;
  const s = (await pool.query(`insert into staff (name, zones) values ('Somchai', '{LAW-3}') returning id`)).rows[0].id;
  const open = (await pool.query(`insert into tickets (room_id, reporter_type, reporter_line_id, category, status) values ($1, 'internal', 'U', 'AIR_OPEN', 'NOTIFIED') returning id`, [room])).rows[0].id;
  await pool.query(`insert into assignments (ticket_id, staff_id, status) values ($1, $2, 'SENT')`, [open, s]);
  await pool.query(`insert into tickets (room_id, reporter_type, reporter_line_id, category, status) values ($1, 'internal', 'U', 'CLOSED_ONE', 'CLOSED')`, [room]);

  const rows = await openTickets(pool);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ roomLabel: 'LAW-301', category: 'AIR_OPEN', status: 'NOTIFIED', assignee: 'Somchai', assignmentStatus: 'SENT' });
});

test('on duty now lists staff whose shift covers the time, without phone numbers', async () => {
  const a = (await pool.query(`insert into staff (name, phone, zones) values ('A', '0812345678', '{LAW-2}') returning id`)).rows[0].id;
  const b = (await pool.query(`insert into staff (name, zones) values ('B', '{LAW-2}') returning id`)).rows[0].id;
  await pool.query(`insert into shifts (staff_id, zone, start_at, end_at) values ($1, 'LAW-2', '2026-12-01T01:00:00Z', '2026-12-01T05:00:00Z'), ($2, 'LAW-2', '2026-12-01T06:00:00Z', '2026-12-01T08:00:00Z')`, [a, b]);
  const rows = await onDutyNow(pool, new Date('2026-12-01T02:00:00Z'));
  expect(rows.map((r) => r.name)).toEqual(['A']);
  expect(JSON.stringify(rows)).not.toContain('0812345678');
});

test('open tickets show the category label and a symptom cut to 80 characters; old free-text categories show as-is', async () => {
  const room = (await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '302', 'LAW-3') returning id`)).rows[0].id;
  const t = (await pool.query(`insert into tickets (room_id, reporter_type, reporter_line_id, category) values ($1, 'internal', 'U', 'computer') returning id`, [room])).rows[0].id;
  await pool.query(`insert into ticket_notes (ticket_id, reporter_line_id, text) values ($1, 'U', $2)`, [t, 'ข'.repeat(120)]);
  await pool.query(`insert into tickets (room_id, reporter_type, reporter_line_id, category) values ($1, 'internal', 'U', 'MIC')`, [room]);
  const rows = await openTickets(pool);
  const byCat = Object.fromEntries(rows.map((r) => [r.category, r]));
  expect(byCat.computer).toMatchObject({ categoryLabel: 'คอมพิวเตอร์', description: 'ข'.repeat(80) + '…' });
  expect(byCat.MIC).toMatchObject({ categoryLabel: 'MIC', description: null });
});

test('the categories page is in the menu for managers only', () => {
  expect(navFor('coordinator').map((n) => n.href)).toContain('/admin/categories');
  expect(navFor('shift_supervisor').map((n) => n.href)).toContain('/admin/categories');
  expect(navFor('staff').map((n) => n.href)).not.toContain('/admin/categories');
  expect(pageAccess({ id: 's', name: 'S', role: 'staff' }, '/admin/categories')).toBe('FORBIDDEN');
});

test('the first symptom is the one written first, even when two notes share a timestamp', async () => {
  const room = (await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '303', 'LAW-3') returning id`)).rows[0].id;
  const t = (await pool.query(`insert into tickets (room_id, reporter_type, reporter_line_id, category) values ($1, 'internal', 'U', 'internet') returning id`, [room])).rows[0].id;
  for (let i = 0; i < 5; i++) {
    await pool.query(
      `insert into ticket_notes (ticket_id, reporter_line_id, text, created_at) values ($1, 'U', $2, '2026-12-01T02:00:00Z')`,
      [t, `note ${i}`],
    );
  }
  expect((await openTickets(pool)).find((r) => r.id === String(t))!.description).toBe('note 0');
  expect((await ticketSummary(pool, String(t))).firstNote).toBe('note 0');
});

test('a room booker sees only the import page, the calendar and their own page, and lands on their own page', () => {
  const booker = { id: 'b', name: 'B', role: 'booker' as const };
  expect(navFor('booker').map((n) => n.href)).toEqual(['/admin/calendar', '/admin/import', '/admin/me']);
  expect(pageAccess(booker, '/admin')).toBe('ME');
  expect(pageAccess(booker, '/admin/import')).toBe('OK');
  expect(pageAccess(booker, '/admin/staff')).toBe('FORBIDDEN');
});
