import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { createWebhookHandler } from '../../src/http/webhook.js';
import { createCronHandler } from '../../src/http/cronTick.js';
import type { Notifier, PushResult } from '../../src/line/notifier.js';

// The whole flow through the production HTTP handlers: signed LINE webhooks in,
// the Cloudflare cron tick as the clock, pushes and replies out.

const channelSecret = 'channel-secret-test';
const cronSecret = 'cron-secret-test';
const base = 'https://app.example';
let pool: Pool;
let stop: () => Promise<void>;
let pushed: string[] = [];
let replies = 0;
const notifier: Notifier = {
  push: async (to): Promise<PushResult> => {
    pushed.push(to);
    return { ok: true };
  },
  reply: async (): Promise<PushResult> => {
    replies++;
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
  replies = 0;
  await pool.query(
    'truncate line_webhook_events, line_api_log, daily_summaries_sent, events, assignments, tickets, sessions, shifts, staff, rooms restart identity cascade',
  );
  await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '205', 'LAW-2')`);
  const a = (await pool.query(`insert into staff (name, zones, line_user_id) values ('A', '{LAW-2}', 'UA') returning id`)).rows[0].id;
  const b = (await pool.query(`insert into staff (name, zones, line_user_id) values ('B', '{LAW-2}', 'UB') returning id`)).rows[0].id;
  // Real clock: PUSHED events carry the database time, and the tick compares to it.
  await pool.query(
    `insert into shifts (staff_id, zone, start_at, end_at) values
       ($1, 'LAW-2', now() - interval '2 hours', now() + interval '2 hours'),
       ($2, 'LAW-2', now() - interval '2 hours', now() + interval '2 hours')`,
    [a, b],
  );
});

let deferred: Promise<unknown> = Promise.resolve();
const deps = () => ({ db: pool, notifier });
const webhook = createWebhookHandler({ getDeps: deps, channelSecret, defer: (p) => void (deferred = p) });

async function send(event: object) {
  const raw = JSON.stringify({ events: [event] });
  const sig = createHmac('sha256', channelSecret).update(Buffer.from(raw)).digest('base64');
  const res = await webhook(new Request(`${base}/api/line/webhook`, { method: 'POST', body: raw, headers: { 'x-line-signature': sig } }));
  expect(res.status).toBe(200);
  await deferred;
}
let n = 0;
const text = (userId: string, body: string) => ({
  type: 'message', webhookEventId: `E${++n}`, replyToken: `RT${n}`, source: { type: 'user', userId }, message: { type: 'text', text: body },
});
const postback = (userId: string, data: string) => ({
  type: 'postback', webhookEventId: `E${++n}`, replyToken: `RT${n}`, source: { type: 'user', userId }, postback: { data },
});
async function tickAt(at: Date) {
  const cron = createCronHandler({ getDeps: deps, cronSecret, now: () => at });
  const res = await cron(new Request(`${base}/api/cron/tick`, { method: 'POST', headers: { 'x-cron-secret': cronSecret } }));
  expect(res.status).toBe(200);
}

test('report → no answer → the cron passes it on → the substitute accepts', async () => {
  await send(text('U_student', 'แจ้ง LAW-205 MIC'));
  expect(pushed).toEqual(['UA']);
  expect(replies).toBe(1); // the student's confirmation

  await tickAt(new Date(Date.now() + 2 * 60_000)); // still inside the 5-minute window
  expect(pushed).toEqual(['UA']);

  await tickAt(new Date(Date.now() + 6 * 60_000)); // window closed
  expect(pushed).toEqual(['UA', 'UB']);

  const b = (await pool.query(`select a.id, a.ticket_id from assignments a join staff s on s.id = a.staff_id where s.line_user_id = 'UB'`)).rows[0];
  await send(postback('UB', `action=ACCEPT&aid=${b.id}`));
  expect((await pool.query('select status from tickets where id = $1', [b.ticket_id])).rows[0].status).toBe('ACCEPTED');
  expect(replies).toBe(2); // B's confirmation with the arrived/done card
});
