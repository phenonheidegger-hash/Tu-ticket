import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { createLiffHandlers } from '../../src/http/liff.js';
import { createCronHandler } from '../../src/http/cronTick.js';
import { createWebhookHandler } from '../../src/http/webhook.js';
import { createHmac } from 'node:crypto';
import type { Notifier, PushResult } from '../../src/line/notifier.js';

// Round 2 end to end through the production handlers: a report from the LIFF form,
// the card with the category's bring list, a second reporter merged into the same
// ticket, the cron passing the ticket on, and the substitute accepting in LINE.

const base = 'https://app.example';
const cronSecret = 'cron-secret-test';
const channelSecret = 'channel-secret-test';
let pool: Pool;
let stop: () => Promise<void>;
let pushed: { to: string; body: string }[] = [];
const notifier: Notifier = {
  push: async (to, messages): Promise<PushResult> => {
    pushed.push({ to, body: JSON.stringify(messages) });
    return { ok: true };
  },
  reply: async (): Promise<PushResult> => ({ ok: true }),
};
const verify = (async (_u: string, init: RequestInit) => {
  const token = new URLSearchParams(String(init.body)).get('id_token');
  return new Response(JSON.stringify({ sub: token === 'tok-1' ? 'U_r1' : 'U_r2' }), { status: 200 });
}) as unknown as typeof fetch;

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});
beforeEach(async () => {
  pushed = [];
  await pool.query(
    'truncate ticket_notes, line_webhook_events, line_api_log, events, assignments, tickets, shifts, staff, rooms restart identity cascade',
  );
  await pool.query(`update categories set bring = '{สาย LAN,เราเตอร์สำรอง}' where code = 'internet'`);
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
afterAll(async () => {
  await pool?.query(`update categories set bring = '{}'`).catch(() => {});
});

let deferred: Promise<unknown> = Promise.resolve();
const deps = () => ({ db: pool, notifier });
const liff = createLiffHandlers({ getDeps: deps, channelId: 'CH', baseUrl: base, fetchFn: verify, defer: (p) => void (deferred = p) });
const webhook = createWebhookHandler({ getDeps: deps, channelSecret, defer: (p) => void (deferred = p) });

async function form(token: string, description: string) {
  const roomId = (await pool.query(`select id from rooms`)).rows[0].id;
  const res = await liff.report(
    new Request(`${base}/api/liff/report`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ roomId, category: 'internet', description, urgent: false }),
    }),
  );
  await deferred;
  return res.json();
}
async function tickAt(at: Date) {
  const cron = createCronHandler({ getDeps: deps, cronSecret, now: () => at });
  expect((await cron(new Request(`${base}/api/cron/tick`, { method: 'POST', headers: { 'x-cron-secret': cronSecret } }))).status).toBe(200);
}
async function postback(userId: string, data: string) {
  const raw = JSON.stringify({ events: [{ type: 'postback', webhookEventId: `E-${data}`, replyToken: 'RT', source: { type: 'user', userId }, postback: { data } }] });
  const sig = createHmac('sha256', channelSecret).update(Buffer.from(raw)).digest('base64');
  expect((await webhook(new Request(`${base}/api/line/webhook`, { method: 'POST', body: raw, headers: { 'x-line-signature': sig } }))).status).toBe(200);
  await deferred;
}

test('LIFF report → card with the bring list → a second report merges → the cron passes it on → the substitute accepts', async () => {
  expect(await form('tok-1', 'เน็ตหลุดทั้งห้อง')).toMatchObject({ kind: 'TICKET' });
  expect(pushed.map((p) => p.to)).toEqual(['UA']);
  expect(pushed[0].body).toContain('อาการ: เน็ตหลุดทั้งห้อง');
  expect(pushed[0].body).toContain('• สาย LAN');

  expect(await form('tok-2', 'wifi ไม่ขึ้น')).toMatchObject({ kind: 'DUPLICATE' });
  expect(pushed).toHaveLength(1);

  await tickAt(new Date(Date.now() + 6 * 60_000));
  expect(pushed.map((p) => p.to)).toEqual(['UA', 'UB']);
  expect(pushed[1].body).toContain('อาการ: เน็ตหลุดทั้งห้อง (+ อีก 1 รายการ)');

  const b = (await pool.query(`select a.id, a.ticket_id from assignments a join staff s on s.id = a.staff_id where s.line_user_id = 'UB'`)).rows[0];
  await postback('UB', `action=ACCEPT&aid=${b.id}`);
  expect((await pool.query('select status from tickets where id = $1', [b.ticket_id])).rows[0].status).toBe('ACCEPTED');
  expect((await pool.query('select count(*)::int as n from tickets')).rows[0].n).toBe(1);
});
