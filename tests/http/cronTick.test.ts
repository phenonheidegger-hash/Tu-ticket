import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { createCronHandler } from '../../src/http/cronTick.js';
import type { Notifier, PushResult } from '../../src/line/notifier.js';

let pool: Pool;
let stop: () => Promise<void>;
const notifier: Notifier = {
  push: async (): Promise<PushResult> => ({ ok: true }),
  reply: async (): Promise<PushResult> => ({ ok: true }),
};
const url = 'https://app.example/api/cron/tick';

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});

const handler = () =>
  createCronHandler({
    getDeps: () => ({ db: pool, notifier }),
    cronSecret: 'cron-secret-test',
    now: () => new Date('2026-12-01T06:00:00+07:00'),
  });

test('without the secret header the endpoint answers 404', async () => {
  expect((await handler()(new Request(url, { method: 'POST' }))).status).toBe(404);
});

test('with a wrong secret the endpoint answers 404', async () => {
  const res = await handler()(new Request(url, { method: 'POST', headers: { 'x-cron-secret': 'nope' } }));
  expect(res.status).toBe(404);
});

test('with the right secret it runs one tick and returns its counts', async () => {
  const res = await handler()(new Request(url, { method: 'POST', headers: { 'x-cron-secret': 'cron-secret-test' } }));
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ stuck: 0, summaries: 0 });
});

test('an empty configured secret never matches (fail closed)', async () => {
  const h = createCronHandler({ getDeps: () => ({ db: pool, notifier }), cronSecret: '' });
  expect((await h(new Request(url, { method: 'POST', headers: { 'x-cron-secret': '' } }))).status).toBe(404);
});
