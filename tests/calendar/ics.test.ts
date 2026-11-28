import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { feedTokenFor, verifyFeedToken } from '../../src/calendar/token.js';
import { buildIcs } from '../../src/calendar/ics.js';
import { registerCalendar } from '../../src/routes/calendar.js';

const secret = 'feed-secret-for-tests';
let pool: Pool;
let stop: () => Promise<void>;
let app: FastifyInstance;
let staffA: string;

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
  app = Fastify({ logger: false });
  registerCalendar(app, pool, secret);
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await stop();
});

beforeEach(async () => {
  await pool.query(
    'truncate events, phone_views, room_visits, assignments, tickets, shifts, sessions, staff, rooms, programs restart identity cascade',
  );
  const room = (await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '201', 'LAW-2') returning id`))
    .rows[0].id;
  const prog = (await pool.query(`insert into programs (code, name) values ('PHD', 'Doctoral') returning id`)).rows[0].id;
  staffA = (await pool.query(`insert into staff (name, zones) values ('A', '{LAW-2}') returning id`)).rows[0].id;
  await pool.query(
    `insert into shifts (staff_id, zone, start_at, end_at) values ($1, 'LAW-2', '2026-12-01T02:00:00Z', '2026-12-01T05:00:00Z')`,
    [staffA],
  );
  // inside the shift
  await pool.query(
    `insert into sessions (room_id, program_id, start_at, end_at, instructor_name)
     values ($1, $2, '2026-12-01T03:00:00Z', '2026-12-01T04:00:00Z', 'Prof A')`,
    [room, prog],
  );
  // outside the shift
  await pool.query(
    `insert into sessions (room_id, program_id, start_at, end_at, instructor_name)
     values ($1, $2, '2026-12-01T07:00:00Z', '2026-12-01T08:00:00Z', 'Prof B')`,
    [room, prog],
  );
});

test('a feed token verifies only for the same staff id and secret', () => {
  const token = feedTokenFor(staffA, secret);
  expect(verifyFeedToken(staffA, token, secret)).toBe(true);
  expect(verifyFeedToken(staffA, 'wrong', secret)).toBe(false);
  expect(verifyFeedToken('other-staff', token, secret)).toBe(false);
  expect(verifyFeedToken(staffA, token, 'other-secret')).toBe(false);
});

test('buildIcs writes VEVENT blocks with UTC times, the summary and the location', () => {
  const ics = buildIcs([
    {
      uid: 's1',
      start: new Date('2026-12-01T03:00:00Z'),
      end: new Date('2026-12-01T04:00:00Z'),
      summary: 'ห้อง 201 ป.โท',
      location: 'ห้อง 201',
    },
  ]);
  expect(ics).toContain('BEGIN:VCALENDAR');
  expect(ics).toContain('BEGIN:VEVENT');
  expect(ics).toContain('UID:s1');
  expect(ics).toContain('DTSTART:20261201T030000Z');
  expect(ics).toContain('DTEND:20261201T040000Z');
  expect(ics).toContain('SUMMARY:ห้อง 201 ป.โท');
  expect(ics).toContain('LOCATION:ห้อง 201');
  expect(ics).toContain('END:VCALENDAR');
});

test('buildIcs escapes commas and semicolons in text', () => {
  const ics = buildIcs([
    { uid: 's2', start: new Date('2026-12-01T03:00:00Z'), end: new Date('2026-12-01T04:00:00Z'), summary: 'A, B; C', location: 'x' },
  ]);
  expect(ics).toContain('SUMMARY:A\\, B\\; C');
});

test('the feed returns 404 for a wrong token', async () => {
  const res = await app.inject({ method: 'GET', url: `/calendar/${staffA}.ics?token=nope` });
  expect(res.statusCode).toBe(404);
});

test('the feed for the right token lists the shift and only the sessions inside it', async () => {
  const token = feedTokenFor(staffA, secret);
  const res = await app.inject({ method: 'GET', url: `/calendar/${staffA}.ics?token=${token}` });
  expect(res.statusCode).toBe(200);
  expect(res.headers['content-type']).toContain('text/calendar');
  expect(res.body).toContain('SUMMARY:เวร LAW-2');
  expect(res.body).toContain('LAW 201');
  expect((res.body.match(/BEGIN:VEVENT/g) ?? []).length).toBe(2); // one shift + one session
});
