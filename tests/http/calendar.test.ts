import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { createCalendarApi, createIcsHandler } from '../../src/http/calendar.js';
import { signSession } from '../../src/auth/session.js';
import { feedTokenFor } from '../../src/calendar/token.js';

const base = 'https://app.example';
const secret = 'session-secret-for-tests-0123456789';
const feedSecret = 'feed-secret-for-tests';
const now = new Date('2026-12-01T02:00:00Z');
let pool: Pool;
let stop: () => Promise<void>;
let ids: Record<string, string> = {};

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});
beforeEach(async () => {
  await pool.query('truncate sessions, shifts, programs, staff, rooms restart identity cascade');
  const q = async (sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows[0]?.id as string;
  const room = await q(`insert into rooms (building, room_no, zone) values ('LAW', '201', 'LAW-2') returning id`);
  ids.coord = await q(`insert into staff (name, role, zones) values ('Coord', 'coordinator', '{}') returning id`);
  ids.a = await q(`insert into staff (name, role, zones) values ('A', 'staff', '{LAW-2}') returning id`);
  ids.b = await q(`insert into staff (name, role, zones) values ('B', 'staff', '{LAW-2}') returning id`);
  await pool.query(`insert into shifts (staff_id, zone, start_at, end_at) values ($1, 'LAW-2', '2026-12-01T02:00:00Z', '2026-12-01T05:00:00Z'), ($2, 'LAW-2', '2026-12-01T06:00:00Z', '2026-12-01T09:00:00Z')`, [ids.a, ids.b]);
  await pool.query(`insert into sessions (room_id, start_at, end_at, instructor_name) values ($1, '2026-12-01T03:00:00Z', '2026-12-01T04:00:00Z', 'Prof A'), ($1, '2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z', 'Prof B')`, [room]);
});

const api = () => createCalendarApi({ getDeps: () => ({ db: pool, notifier: null as any }), sessionSecret: secret, baseUrl: base, now: () => now });
const as = async (who: string, qs: string) =>
  new Request(`${base}/api/admin/calendar?${qs}`, { headers: { cookie: `tl_session=${await signSession(ids[who], secret, now)}` } });
const range = 'from=2026-12-01T00:00:00%2B07:00&to=2026-12-02T00:00:00%2B07:00';

test('a coordinator gets classes and all shifts', async () => {
  const res = await api()(await as('coord', range));
  expect(res.status).toBe(200);
  const d = await res.json();
  expect(d.sessions).toHaveLength(2);
  expect(d.shifts).toHaveLength(2);
});

test('a staff member gets only their own shifts, even when asking for more', async () => {
  const d = await (await api()(await as('a', range))).json();
  expect(d.shifts.map((s: any) => s.staffId)).toEqual([ids.a]);
  expect(d.sessions).toEqual([]);
});

test('a missing or bad range is 400', async () => {
  expect((await api()(await as('coord', 'from=yesterday'))).status).toBe(400);
});

// ICS feed, moved from the Fastify route (behaviour unchanged).
const ics = () => createIcsHandler({ getDb: () => pool, feedSecret });

test('the ICS feed answers 404 for a wrong token', async () => {
  const res = await ics()(new Request(`${base}/calendar/${ids.a}.ics?token=nope`), `${ids.a}.ics`);
  expect(res.status).toBe(404);
});

test('the ICS feed for the right token lists the shift and only the class inside it', async () => {
  const token = feedTokenFor(ids.a, feedSecret);
  const res = await ics()(new Request(`${base}/calendar/${ids.a}.ics?token=${token}`), `${ids.a}.ics`);
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('text/calendar');
  const body = await res.text();
  expect(body).toContain('SUMMARY:เวร LAW-2');
  expect(body).toContain('Prof A');
  expect(body).not.toContain('Prof B');
  expect((body.match(/BEGIN:VEVENT/g) ?? []).length).toBe(2);
});
