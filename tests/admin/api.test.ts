import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import type { FastifyInstance } from 'fastify';
import { startTestDb } from '../helpers/testDb.js';
import { buildAdminApp } from '../../src/admin/app.js';

let pool: Pool;
let stop: () => Promise<void>;
let app: FastifyInstance;

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
  app = await buildAdminApp({ db: pool, resolveUser: async (req) => {
    const role = req.headers['x-test-role'];
    return typeof role === 'string' ? { id: 'u1', name: 'tester', role: role as any } : null;
  } });
});
afterAll(async () => {
  await app.close();
  await stop();
});
beforeEach(async () => {
  await pool.query('truncate rooms, staff, shifts, external_presenters restart identity cascade');
});

test('admin routes refuse requests with no signed-in user (401)', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/rooms' });
  expect(res.statusCode).toBe(401);
});

test('a staff role cannot create rooms (403)', async () => {
  const res = await app.inject({
    method: 'POST',
    url: '/api/rooms',
    headers: { 'x-test-role': 'staff' },
    payload: { building: 'LAW', roomNo: '210', zone: 'LAW-2' },
  });
  expect(res.statusCode).toBe(403);
});

test('an admin creates a room and it is listed', async () => {
  const created = await app.inject({
    method: 'POST',
    url: '/api/rooms',
    headers: { 'x-test-role': 'admin' },
    payload: { building: 'LAW', roomNo: '210', zone: 'LAW-2' },
  });
  expect(created.statusCode).toBe(201);

  const list = await app.inject({ method: 'GET', url: '/api/rooms', headers: { 'x-test-role': 'admin' } });
  expect(list.json().map((r: { roomNo: string }) => r.roomNo)).toEqual(['210']);
});

test('the staff list never includes phone numbers (phone is only read through the logged endpoint)', async () => {
  await pool.query(`insert into staff (name, phone, zones) values ('S1', '0812345678', '{LAW-2}')`);
  const list = await app.inject({ method: 'GET', url: '/api/staff', headers: { 'x-test-role': 'admin' } });
  expect(list.statusCode).toBe(200);
  expect(JSON.stringify(list.json())).not.toContain('0812345678');
});

test('an admin approves a pending external presenter', async () => {
  const p = await pool.query(
    `insert into external_presenters (name, status) values ('Guest', 'PENDING') returning id`,
  );
  const res = await app.inject({
    method: 'POST',
    url: `/api/presenters/${p.rows[0].id}/approve`,
    headers: { 'x-test-role': 'admin' },
  });
  expect(res.statusCode).toBe(200);
  const row = (await pool.query('select status from external_presenters where id = $1', [p.rows[0].id])).rows[0];
  expect(row.status).toBe('APPROVED');
});
