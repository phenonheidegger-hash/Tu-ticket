import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { createWebhookHandler } from '../../src/http/webhook.js';
import type { Notifier, PushResult } from '../../src/line/notifier.js';

const secret = 'channel-secret-test';
const url = 'https://app.example/api/line/webhook';
let pool: Pool;
let stop: () => Promise<void>;

const notifier: Notifier = {
  push: async (): Promise<PushResult> => ({ ok: true }),
  reply: async (): Promise<PushResult> => ({ ok: true }),
};

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});
beforeEach(async () => {
  await pool.query(
    'truncate line_webhook_events, line_api_log, events, assignments, tickets, shifts, staff, rooms restart identity cascade',
  );
  await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '205', 'LAW-2')`);
});

function signed(body: object): Request {
  const raw = JSON.stringify(body);
  const sig = createHmac('sha256', secret).update(Buffer.from(raw)).digest('base64');
  return new Request(url, { method: 'POST', body: raw, headers: { 'x-line-signature': sig, 'content-type': 'application/json' } });
}

function build(opts: { makeHandler?: () => (e: any) => Promise<void>; log?: (e: unknown) => void } = {}) {
  let pending: Promise<unknown> = Promise.resolve();
  const handler = createWebhookHandler({
    getDeps: () => ({ db: pool, notifier }),
    channelSecret: secret,
    defer: (p) => {
      pending = p;
    },
    log: opts.log,
    makeHandler: opts.makeHandler ? () => opts.makeHandler!() : undefined,
  });
  return { handler, deferred: () => pending };
}

test('a bad signature gets 401 and nothing is processed', async () => {
  let called = false;
  const { handler } = build({ makeHandler: () => async () => void (called = true) });
  const res = await handler(new Request(url, { method: 'POST', body: '{"events":[]}', headers: { 'x-line-signature': 'bad' } }));
  expect(res.status).toBe(401);
  expect(called).toBe(false);
});

test('a good signature gets 200 at once; one failing event does not stop the next (Review Focus 4)', async () => {
  const handled: string[] = [];
  const logged: unknown[] = [];
  const { handler, deferred } = build({
    makeHandler: () => async (e) => {
      handled.push(e.tag);
      if (e.tag === 'first') throw new Error('boom');
    },
    log: (e) => void logged.push(e),
  });

  const res = await handler(
    signed({ events: [{ tag: 'first', webhookEventId: 'E1' }, { tag: 'second', webhookEventId: 'E2' }] }),
  );
  expect(res.status).toBe(200);
  await deferred();
  expect(handled).toEqual(['first', 'second']);
  expect(logged).toHaveLength(1);
});

test('a redelivered event (same webhookEventId) is processed once (Review Focus 4)', async () => {
  const { handler, deferred } = build(); // the real LINE handler
  const event = {
    type: 'message',
    webhookEventId: 'E-REPORT-1',
    replyToken: 'RT1',
    deliveryContext: { isRedelivery: false },
    source: { type: 'user', userId: 'U_student' },
    message: { type: 'text', text: 'แจ้ง LAW-205 MIC' },
  };
  await handler(signed({ events: [event] }));
  await deferred();
  await handler(signed({ events: [{ ...event, deliveryContext: { isRedelivery: true } }] }));
  await deferred();
  expect((await pool.query('select count(*)::int as n from tickets')).rows[0].n).toBe(1);
});

test('each received webhook is written to line_api_log', async () => {
  const { handler, deferred } = build({ makeHandler: () => async () => {} });
  await handler(signed({ events: [] }));
  await deferred();
  const row = (await pool.query(`select direction, method, endpoint, status from line_api_log`)).rows[0];
  expect(row).toEqual({ direction: 'in', method: 'POST', endpoint: '/api/line/webhook', status: 200 });
});

test('an empty channel secret refuses every request (fail closed)', async () => {
  let called = false;
  const handler = createWebhookHandler({
    getDeps: () => ({ db: pool, notifier }),
    channelSecret: '',
    defer: () => {},
    makeHandler: () => async () => void (called = true),
  });
  const raw = '{"events":[{"type":"message"}]}';
  const sig = createHmac('sha256', '').update(Buffer.from(raw)).digest('base64');
  const res = await handler(new Request(url, { method: 'POST', body: raw, headers: { 'x-line-signature': sig } }));
  expect(res.status).toBe(500);
  expect(called).toBe(false);
});

test('a secret pasted with spaces or a newline around it still verifies; a bad signature logs the secret length, never the secret', async () => {
  const logged: unknown[] = [];
  const handler = createWebhookHandler({
    getDeps: () => ({ db: pool, notifier }),
    channelSecret: ` ${secret}\n`,
    defer: () => {},
    log: (e) => logged.push(e),
    makeHandler: () => async () => {},
  });
  expect((await handler(signed({ events: [] }))).status).toBe(200);
  expect((await handler(new Request(url, { method: 'POST', body: '{"events":[]}', headers: { 'x-line-signature': 'bad' } }))).status).toBe(401);
  expect(String(logged[0])).toContain(`${secret.length} characters`);
  expect(String(logged[0])).not.toContain(secret);
});
