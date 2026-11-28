import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { writeAudit } from '../../src/admin/audit.js';

let pool: Pool;
let stop: () => Promise<void>;

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});

test('round-1 tables and columns exist', async () => {
  const tables = (
    await pool.query(`select table_name from information_schema.tables where table_schema = 'public'`)
  ).rows.map((r) => r.table_name);
  for (const t of ['admin_audit', 'staff_link_codes', 'daily_summaries_sent', 'line_webhook_events', 'line_api_log']) {
    expect(tables).toContain(t);
  }
  const cols = (
    await pool.query(
      `select table_name || '.' || column_name as c from information_schema.columns where table_schema = 'public'`,
    )
  ).rows.map((r) => r.c);
  expect(cols).toContain('staff.line_blocked_at');
  expect(cols).toContain('assignments.push_retry_key');
});

test('admin_audit is append-only', async () => {
  await writeAudit(pool, { actor: 'S1', action: 'room.create', target: 'room:1', payload: { a: 1 } });
  const id = (await pool.query('select id from admin_audit limit 1')).rows[0].id;
  await expect(pool.query(`update admin_audit set action = 'x' where id = $1`, [id])).rejects.toThrow(/append-only/);
  await expect(pool.query(`delete from admin_audit where id = $1`, [id])).rejects.toThrow(/append-only/);
});

test('daily_summaries_sent allows one row per staff per day', async () => {
  const s = (await pool.query(`insert into staff (name) values ('A') returning id`)).rows[0].id;
  await pool.query(`insert into daily_summaries_sent (staff_id, summary_date) values ($1, '2026-12-01')`, [s]);
  await expect(
    pool.query(`insert into daily_summaries_sent (staff_id, summary_date) values ($1, '2026-12-01')`, [s]),
  ).rejects.toThrow(/duplicate key/);
});
