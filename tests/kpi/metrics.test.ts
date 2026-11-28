import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { doneByCategory, staffKpi } from '../../src/kpi/metrics.js';

let pool: Pool;
let stop: () => Promise<void>;

const from = new Date('2026-11-29T00:00:00Z');
const to = new Date('2026-12-02T00:00:00Z');
let staffA: string;
let roomId: string;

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
  roomId = (await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '201', 'LAW-2') returning id`))
    .rows[0].id;
  staffA = (await pool.query(`insert into staff (name, zones) values ('A', '{LAW-2}') returning id`)).rows[0].id;
});

async function ticket(): Promise<string> {
  return (
    await pool.query(
      `insert into tickets (room_id, reporter_type, reporter_line_id, category)
       values ($1, 'internal', 'U_r', 'AIR') returning id`,
      [roomId],
    )
  ).rows[0].id;
}

test('KPI counts response, travel, time on site, declines and unclosed visits from the log', async () => {
  // Visit 1: sent 02:00, accepted 02:01, arrived 02:05, done 02:20 on 1 Dec.
  const t1 = await ticket();
  await pool.query(
    `insert into assignments (ticket_id, staff_id, status, sent_at, accepted_at, arrived_at, done_at)
     values ($1, $2, 'DONE', '2026-12-01T02:00:00Z', '2026-12-01T02:01:00Z', '2026-12-01T02:05:00Z', '2026-12-01T02:20:00Z')`,
    [t1, staffA],
  );
  await pool.query(
    `insert into room_visits (staff_id, room_id, ticket_id, arrived_at, left_at)
     values ($1, $2, $3, '2026-12-01T02:05:00Z', '2026-12-01T02:20:00Z')`,
    [staffA, roomId, t1],
  );

  // Visit 2: accepted 30 Nov 09:01, arrived 10:00, never marked done (unclosed).
  const t2 = await ticket();
  await pool.query(
    `insert into assignments (ticket_id, staff_id, status, sent_at, accepted_at, arrived_at)
     values ($1, $2, 'ARRIVED', '2026-11-30T09:00:00Z', '2026-11-30T09:01:00Z', '2026-11-30T10:00:00Z')`,
    [t2, staffA],
  );
  await pool.query(
    `insert into room_visits (staff_id, room_id, ticket_id, arrived_at)
     values ($1, $2, $3, '2026-11-30T10:00:00Z')`,
    [staffA, roomId, t2],
  );

  // Declined because busy in another room: counts as other-room, not as a fault.
  const t3 = await ticket();
  await pool.query(
    `insert into assignments (ticket_id, staff_id, status, decline_reason, sent_at)
     values ($1, $2, 'DECLINED', 'UNAVAILABLE_OTHER_ROOM', '2026-12-01T03:00:00Z')`,
    [t3, staffA],
  );

  // Push failure: the system's fault, not the staff's. Must not count as a decline.
  const t4 = await ticket();
  await pool.query(
    `insert into assignments (ticket_id, staff_id, status, decline_reason, sent_at)
     values ($1, $2, 'DECLINED', 'PUSH_FAILED_NOT_FRIEND', '2026-12-01T04:00:00Z')`,
    [t4, staffA],
  );

  const k = await staffKpi(pool, staffA, from, to);

  expect(k.accepted).toBe(2);
  expect(k.done).toBe(1);
  expect(k.medianResponseSec).toBe(60);
  expect(k.medianTravelSec).toBe(1890); // median of 240s (visit 1) and 3540s (visit 2)
  expect(k.onSiteSecByRoom['201']).toBe(900);
  expect(k.declinedOtherRoom).toBe(1);
  expect(k.declinedOther).toBe(0);
  expect(k.unclosedCount).toBe(1);
});

test('a staff member with no activity gets zeros and null medians', async () => {
  const k = await staffKpi(pool, staffA, from, to);
  expect(k.accepted).toBe(0);
  expect(k.medianResponseSec).toBeNull();
  expect(k.onSiteSecByRoom).toEqual({});
});

test('doneByCategory counts closed work per category; old free-text categories count as อื่น ๆ', async () => {
  const room = (await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '501', 'LAW-5') returning id`)).rows[0].id;
  const s = (await pool.query(`insert into staff (name) values ('K') returning id`)).rows[0].id;
  const other = (await pool.query(`insert into staff (name) values ('L') returning id`)).rows[0].id;
  const ticket = async (category: string) =>
    (await pool.query(`insert into tickets (room_id, reporter_type, reporter_line_id, category) values ($1, 'internal', 'U', $2) returning id`, [room, category])).rows[0].id;
  const done = async (staff: string, category: string, at: string) =>
    pool.query(`insert into assignments (ticket_id, staff_id, status, done_at) values ($1, $2, 'DONE', $3)`, [await ticket(category), staff, at]);
  await done(s, 'internet', '2026-11-30T03:00:00Z');
  await done(s, 'internet', '2026-11-30T04:00:00Z');
  await done(s, 'MIC', '2026-11-30T05:00:00Z');
  await done(s, 'other', '2026-11-30T06:00:00Z');
  await done(s, 'computer', '2026-12-05T03:00:00Z'); // outside the range
  await done(other, 'facility', '2026-11-30T03:00:00Z'); // someone else
  expect(await doneByCategory(pool, s, from, to)).toEqual([
    { label: 'internet', count: 2 },
    { label: 'อื่น ๆ', count: 2 },
  ]);
});
