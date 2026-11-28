import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { seedAdmin } from '../../scripts/seedAdminLib.js';

let pool: Pool;
let stop: () => Promise<void>;

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});

test('seedAdmin creates an admin and returns a one-time link to bind their LINE account', async () => {
  const url = await seedAdmin(pool, 'First Admin', 'https://app.example', new Date('2026-12-01T02:00:00Z'));
  expect(url).toMatch(/^https:\/\/app\.example\/link\/[A-Za-z0-9_-]{32}$/);
  const row = (await pool.query(`select role, status, line_user_id from staff where name = 'First Admin'`)).rows[0];
  expect(row).toEqual({ role: 'admin', status: 'ACTIVE', line_user_id: null });
});
