import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { listCategories } from '../../src/reports/categories.js';

let pool: Pool;
let stop: () => Promise<void>;

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});

test('migration seeds the four categories in order', async () => {
  const cats = await listCategories(pool);
  expect(cats.map((c) => c.code)).toEqual(['computer', 'facility', 'internet', 'other']);
  expect(cats.map((c) => c.label)).toEqual(['คอมพิวเตอร์', 'facility', 'internet', 'อื่น ๆ']);
  expect(cats.every((c) => c.bring.length === 0 && c.active)).toBe(true);
});

test('a note longer than 500 characters is refused by the database', async () => {
  const room = (await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '901', 'LAW-9') returning id`)).rows[0].id;
  const t = (
    await pool.query(
      `insert into tickets (room_id, reporter_type, reporter_line_id, category) values ($1, 'internal', 'U1', 'internet') returning id`,
      [room],
    )
  ).rows[0].id;
  await pool.query(`insert into ticket_notes (ticket_id, reporter_line_id, text) values ($1, 'U1', $2)`, [t, 'ก'.repeat(500)]);
  await expect(
    pool.query(`insert into ticket_notes (ticket_id, reporter_line_id, text) values ($1, 'U1', $2)`, [t, 'ก'.repeat(501)]),
  ).rejects.toThrow();
  await expect(pool.query(`insert into ticket_notes (ticket_id, reporter_line_id, text) values ($1, 'U1', '')`, [t])).rejects.toThrow();
});

test('a link code must belong to exactly one of staff or presenter', async () => {
  const s = (await pool.query(`insert into staff (name) values ('S') returning id`)).rows[0].id;
  const p = (await pool.query(`insert into external_presenters (name) values ('P') returning id`)).rows[0].id;
  const ins = (hash: string, staffId: string | null, presenterId: string | null) =>
    pool.query(
      `insert into staff_link_codes (code_hash, staff_id, presenter_id, expires_at) values ($1, $2, $3, now() + interval '1 day')`,
      [hash, staffId, presenterId],
    );
  await ins('h1', s, null);
  await ins('h2', null, p);
  await expect(ins('h3', s, p)).rejects.toThrow();
  await expect(ins('h4', null, null)).rejects.toThrow();
});
