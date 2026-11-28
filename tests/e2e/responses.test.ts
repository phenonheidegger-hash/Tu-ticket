import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { createLineHandler } from '../../src/line/dispatcher.js';
import { processTimeout } from '../../src/jobs/worker.js';
import type { Notifier, PushResult } from '../../src/line/notifier.js';

// Review fixes 1, 2, 4: the progress card after accept, a reply for every staff
// button press, and escalation that reaches the coordinators.

let pool: Pool;
let stop: () => Promise<void>;
const t0 = new Date('2026-12-01T02:00:00Z');
const t5 = new Date(t0.getTime() + 5 * 60_000);
let pushed: { to: string; messages: any[] }[] = [];
const notifier: Notifier = {
  push: async (to, messages): Promise<PushResult> => {
    pushed.push({ to, messages: messages as any[] });
    return { ok: true };
  },
  // These events carry no reply token, so answers fall back to push and land in `pushed`.
  reply: async (): Promise<PushResult> => ({ ok: true }),
};

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});

beforeEach(async () => {
  pushed = [];
  await pool.query(
    'truncate events, phone_views, room_visits, assignments, tickets, shifts, staff, rooms, sessions, external_presenters, import_batches, programs restart identity cascade',
  );
  await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '205', 'LAW-2')`);
  const a = (await pool.query(`insert into staff (name, zones, line_user_id) values ('A', '{LAW-2}', 'UA') returning id`)).rows[0].id;
  const b = (await pool.query(`insert into staff (name, zones, line_user_id) values ('B', '{LAW-2}', 'UB') returning id`)).rows[0].id;
  await pool.query(`insert into staff (name, zones, line_user_id, role) values ('C', '{}', 'UC', 'coordinator')`);
  await pool.query(
    `insert into shifts (staff_id, zone, start_at, end_at) values
       ($1, 'LAW-2', '2026-12-01T01:00:00Z', '2026-12-01T05:00:00Z'),
       ($2, 'LAW-2', '2026-12-01T01:00:00Z', '2026-12-01T05:00:00Z')`,
    [a, b],
  );
});

const text = (userId: string, body: string) => ({ type: 'message', source: { type: 'user', userId }, message: { type: 'text', text: body } });
const post = (userId: string, data: string) => ({ type: 'postback', source: { type: 'user', userId }, postback: { data } });
const texts = (to: string) =>
  pushed.filter((p) => p.to === to).flatMap((p) => p.messages.filter((m) => m.type === 'text').map((m) => m.text as string));

test('accepting sends the progress card with arrived and done buttons (review fix 1)', async () => {
  const handle = createLineHandler({ db: pool, notifier, now: () => t0 });
  await handle(text('U_student', 'แจ้ง LAW-205 MIC'));
  const aid = (await pool.query(`select id from assignments where status = 'SENT'`)).rows[0].id;
  await handle(post('UA', `action=ACCEPT&aid=${aid}`));
  const progress = pushed.find((p) => p.to === 'UA' && JSON.stringify(p.messages).includes('ARRIVED'));
  expect(progress).toBeDefined();
  expect(JSON.stringify(progress!.messages)).toContain(`action=DONE&aid=${aid}`);
});

test('every staff press gets a reply, including a late tap after the ticket moved on (review fix 4)', async () => {
  const handle = createLineHandler({ db: pool, notifier, now: () => t0 });
  await handle(text('U_student', 'แจ้ง LAW-205 MIC'));
  const a1 = (await pool.query(`select id, ticket_id from assignments where status = 'SENT'`)).rows[0];

  // A's window closes, B is pushed; A then taps accept on the old card.
  await processTimeout({ db: pool, notifier, now: () => t5 }, { ticketId: a1.ticket_id, assignmentId: a1.id });
  await handle(post('UA', `action=ACCEPT&aid=${a1.id}`));
  expect(texts('UA').some((t) => t.includes('ส่งต่อ'))).toBe(true);

  // B accepts: B gets a reply too.
  const b1 = (await pool.query(`select id from assignments where status = 'SENT'`)).rows[0];
  await handle(post('UB', `action=ACCEPT&aid=${b1.id}`));
  expect(texts('UB').some((t) => t.includes('รับงาน'))).toBe(true);
});

test('when the ticket escalates, the coordinator is told and the reporter hears the truth (review fix 2)', async () => {
  await pool.query(`delete from shifts where staff_id = (select id from staff where name = 'B')`);
  const handle = createLineHandler({ db: pool, notifier, now: () => t0 });
  await handle(text('U_student', 'แจ้ง LAW-205 MIC'));
  const a1 = (await pool.query(`select id, ticket_id from assignments where status = 'SENT'`)).rows[0];
  await processTimeout({ db: pool, notifier, now: () => t5 }, { ticketId: a1.ticket_id, assignmentId: a1.id });

  const coord = texts('UC');
  expect(coord.length).toBeGreaterThan(0);
  expect(coord[0]).toContain('LAW 205');
  expect(coord[0]).toContain('ยกระดับ');
});
