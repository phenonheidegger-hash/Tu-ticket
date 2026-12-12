import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { createLineHandler } from '../../src/line/dispatcher.js';
import { processTimeout } from '../../src/jobs/worker.js';
import type { Notifier, PushResult } from '../../src/line/notifier.js';

// Offline end-to-end run of the whole flow: LINE events in, LINE pushes and replies out.

let pool: Pool;
let stop: () => Promise<void>;

const t0 = new Date('2026-12-01T02:00:00Z');
const t5 = new Date(t0.getTime() + 5 * 60_000);

let pushed: { to: string; messages: any[] }[] = [];
let replied: { token: string; messages: any[] }[] = [];

const notifier: Notifier = {
  push: async (to, messages): Promise<PushResult> => {
    pushed.push({ to, messages: messages as any[] });
    return { ok: true };
  },
  reply: async (token, messages): Promise<PushResult> => {
    replied.push({ token, messages: messages as any[] });
    return { ok: true };
  },
};

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});

beforeEach(async () => {
  pushed = [];
  replied = [];
  await pool.query(
    'truncate events, phone_views, room_visits, assignments, tickets, shifts, staff, rooms, sessions, external_presenters, import_batches, programs restart identity cascade',
  );
  await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '205', 'LAW-2')`);
  const a = (await pool.query(`insert into staff (name, zones, line_user_id) values ('A', '{LAW-2}', 'UA') returning id`))
    .rows[0].id;
  const b = (await pool.query(`insert into staff (name, zones, line_user_id) values ('B', '{LAW-2}', 'UB') returning id`))
    .rows[0].id;
  await pool.query(
    `insert into shifts (staff_id, zone, start_at, end_at) values
       ($1, 'LAW-2', '2026-12-01T01:00:00Z', '2026-12-01T05:00:00Z'),
       ($2, 'LAW-2', '2026-12-01T01:00:00Z', '2026-12-01T05:00:00Z')`,
    [a, b],
  );
});

let tokens = 0;
function textEvent(userId: string, text: string) {
  return { type: 'message', replyToken: `RT${++tokens}`, source: { type: 'user', userId }, message: { type: 'text', text } };
}
function postbackEvent(userId: string, data: string) {
  return { type: 'postback', replyToken: `RT${++tokens}`, source: { type: 'user', userId }, postback: { data } };
}

test('report, first staff times out, substitute accepts: the whole flow works end to end', async () => {
  const handle = createLineHandler({ db: pool, notifier, now: () => t0 });

  // 1. A student reports a microphone fault in LAW-205.
  await handle(textEvent('U_student', 'แจ้ง LAW-205 MIC'));
  expect(pushed.map((p) => p.to)).toEqual(['UA']);
  expect(JSON.stringify(pushed[0].messages)).toContain('LAW-205');
  expect(replied).toHaveLength(1); // the student's confirmation is a free reply

  const first = (await pool.query(`select id, ticket_id from assignments where status = 'SENT'`)).rows[0];

  // 2. A does not answer; the window closes; the ticket passes to B.
  await processTimeout({ db: pool, notifier, now: () => t5 }, { ticketId: first.ticket_id, assignmentId: first.id });
  expect(pushed.map((p) => p.to)).toEqual(['UA', 'UB']);

  // 3. B taps accept on the card.
  const bAssignment = (await pool.query(`select id from assignments where status = 'SENT'`)).rows[0];
  await handle(postbackEvent('UB', `action=ACCEPT&aid=${bAssignment.id}`));

  const ticket = (await pool.query('select status from tickets where id = $1', [first.ticket_id])).rows[0];
  expect(ticket.status).toBe('ACCEPTED');

  // 4. A taps accept late on the old card: nothing changes.
  await handle(postbackEvent('UA', `action=ACCEPT&aid=${first.id}`));
  const oldStatus = (await pool.query('select status from assignments where id = $1', [first.id])).rows[0].status;
  expect(oldStatus).toBe('TIMED_OUT');

  // The log keeps the order: created, sent, pushed, timed out, sent, pushed, accepted.
  const actions = (
    await pool.query('select action from events where ticket_id = $1 order by id', [first.ticket_id])
  ).rows.map((r) => r.action);
  expect(actions).toEqual(['CREATED', 'SENT', 'PUSHED', 'TIMED_OUT', 'SENT', 'PUSHED', 'ACCEPTED']);
});

test('a text that is not a report gets a short reply and creates no ticket', async () => {
  const handle = createLineHandler({ db: pool, notifier, now: () => t0 });
  await handle(textEvent('U_student', 'สวัสดี'));
  const n = (await pool.query('select count(*)::int as n from tickets')).rows[0].n;
  expect(n).toBe(0);
  expect(pushed).toHaveLength(0);
  expect(replied).toHaveLength(1);
});
