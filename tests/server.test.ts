import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { startTestDb } from './helpers/testDb.js';
import { buildServer } from '../src/server.js';

let pool: Pool;
let stop: () => Promise<void>;
let app: FastifyInstance;
const secret = 'channel-secret-test';
const body = JSON.stringify({ events: [] });

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
  app = await buildServer({
    db: pool,
    channelSecret: secret,
    notifier: { push: async () => ({ ok: true }) },
    queue: { send: async () => 'job' },
    feedSecret: 'feed-secret',
    resolveUser: async () => null,
  });
});
afterAll(async () => {
  await app.close();
  await stop();
});

test('the webhook rejects a bad signature with 401', async () => {
  const res = await app.inject({
    method: 'POST',
    url: '/line/webhook',
    headers: { 'content-type': 'application/json', 'x-line-signature': 'bad' },
    payload: body,
  });
  expect(res.statusCode).toBe(401);
});

test('the webhook accepts a correctly signed body with 200', async () => {
  const sig = createHmac('sha256', secret).update(Buffer.from(body)).digest('base64');
  const res = await app.inject({
    method: 'POST',
    url: '/line/webhook',
    headers: { 'content-type': 'application/json', 'x-line-signature': sig },
    payload: body,
  });
  expect(res.statusCode).toBe(200);
});

test('the admin routes are mounted and refuse anonymous requests', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/rooms' });
  expect(res.statusCode).toBe(401);
});
