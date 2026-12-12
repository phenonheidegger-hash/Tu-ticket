import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { calendarData } from '../../src/calendar/calendarData.js';

let pool: Pool;
let stop: () => Promise<void>;
const from = new Date('2026-12-01T00:00:00+07:00');
const to = new Date('2026-12-02T00:00:00+07:00');
let ids: Record<string, string> = {};

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});
beforeEach(async () => {
  await pool.query('truncate events, assignments, tickets, sessions, shifts, programs, staff, rooms restart identity cascade');
  const q = async (sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows[0]?.id as string;
  ids.r211 = await q(`insert into rooms (building, room_no, zone) values ('LAW', '211', 'LAW-2') returning id`);
  ids.r305 = await q(`insert into rooms (building, room_no, zone) values ('LAW', '305', 'LAW-3') returning id`);
  ids.llb = await q(`insert into programs (code, name) values ('LLB', 'LLB') returning id`);
  ids.phd = await q(`insert into programs (code, name) values ('PHD', 'PhD') returning id`);
  ids.a = await q(`insert into staff (name, zones) values ('A', '{LAW-2}') returning id`);
  ids.b = await q(`insert into staff (name, zones) values ('B', '{LAW-2}') returning id`);
  // A covers LAW-2 from 08:00 to 12:00; nobody covers LAW-3.
  await pool.query(`insert into shifts (staff_id, zone, start_at, end_at) values ($1, 'LAW-2', '2026-12-01T08:00:00+07:00', '2026-12-01T12:00:00+07:00')`, [ids.a]);
  await pool.query(`insert into shifts (staff_id, zone, start_at, end_at) values ($1, 'LAW-2', '2026-12-01T13:00:00+07:00', '2026-12-01T16:00:00+07:00')`, [ids.b]);
  ids.s1 = await q(`insert into sessions (room_id, program_id, start_at, end_at, instructor_name) values ($1, $2, '2026-12-01T09:00:00+07:00', '2026-12-01T10:30:00+07:00', 'อ.สมชาย') returning id`, [ids.r211, ids.llb]);
  ids.s2 = await q(`insert into sessions (room_id, program_id, start_at, end_at) values ($1, $2, '2026-12-01T09:00:00+07:00', '2026-12-01T11:00:00+07:00') returning id`, [ids.r305, ids.phd]);
  // A ticket raised during s1 in room 211.
  await pool.query(`insert into tickets (room_id, reporter_type, reporter_line_id, category, created_at) values ($1, 'internal', 'U_r', 'MIC', '2026-12-01T09:20:00+07:00')`, [ids.r211]);
});

test('sessions and shifts in the window are returned, with labels and ticket counts', async () => {
  const d = await calendarData(pool, { from, to });
  expect(d.sessions.map((s) => s.roomLabel).sort()).toEqual(['LAW-211', 'LAW-305']);
  const s1 = d.sessions.find((s) => s.id === ids.s1)!;
  expect(s1).toMatchObject({ programCode: 'LLB', instructor: 'อ.สมชาย', zone: 'LAW-2', ticketCount: 1 });
  expect(d.shifts.map((s) => s.staffName).sort()).toEqual(['A', 'B']);
});

test('a class with no shift in its zone at that time is a gap', async () => {
  const d = await calendarData(pool, { from, to });
  expect(d.gaps).toEqual([{ sessionId: ids.s2, zone: 'LAW-3' }]);
});

test('filters by program and by zone', async () => {
  expect((await calendarData(pool, { from, to, programCode: 'LLB' })).sessions.map((s) => s.id)).toEqual([ids.s1]);
  const z3 = await calendarData(pool, { from, to, zone: 'LAW-3' });
  expect(z3.sessions.map((s) => s.id)).toEqual([ids.s2]);
  expect(z3.shifts).toEqual([]);
});

test('onlyStaffId returns only that person\'s shifts and no classes', async () => {
  const d = await calendarData(pool, { from, to, onlyStaffId: ids.b });
  expect(d.shifts.map((s) => s.staffId)).toEqual([ids.b]);
  expect(d.sessions).toEqual([]);
  expect(d.gaps).toEqual([]);
});
