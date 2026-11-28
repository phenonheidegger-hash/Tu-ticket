import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { importSchedule } from '../../src/admin/importSchedule.js';

let pool: Pool;
let stop: () => Promise<void>;

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});

beforeEach(async () => {
  await pool.query(
    'truncate events, phone_views, room_visits, assignments, tickets, shifts, staff, sessions, external_presenters, import_batches, rooms, programs restart identity cascade',
  );
  await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '202', 'LAW-2'), ('LAW', '203', 'LAW-2')`);
  await pool.query(`insert into programs (code, name) values ('PHD', 'Doctoral'), ('MASTER', 'Master')`);
});

const header = 'room_code,start_at,end_at,program_code,instructor_name';

test('duplicate rows are skipped and overlapping rows in one room are reported as conflicts (Review Focus 4)', async () => {
  const csv = [
    header,
    'LAW-202,2026-12-01T02:00:00Z,2026-12-01T05:00:00Z,PHD,"Prof A"', // created
    'LAW-202,2026-12-01T02:00:00Z,2026-12-01T05:00:00Z,PHD,"Prof A"', // duplicate of the row above
    'LAW-202,2026-12-01T04:00:00Z,2026-12-01T07:00:00Z,MASTER,"Prof B"', // overlaps the first row
    'LAW-203,2026-12-01T04:00:00Z,2026-12-01T07:00:00Z,MASTER,"Prof C"', // different room: created
  ].join('\n');

  const r = await importSchedule(pool, Buffer.from(csv, 'utf8'), 'ภาคต้น', 'admin1');

  expect(r.skipped).toBe(1);
  expect(r.conflicts).toHaveLength(1);
  expect(r.conflicts[0].row).toBe(3); // 1-based data row number (header excluded)
  expect(r.created).toBe(2);
  const n = (await pool.query('select count(*)::int as n from sessions')).rows[0].n;
  expect(n).toBe(r.created);
});

test('a row with an unknown room or program is reported as an error and not stored', async () => {
  const csv = [
    header,
    'LAW-999,2026-12-01T02:00:00Z,2026-12-01T05:00:00Z,PHD,"Prof A"',
    'LAW-202,2026-12-01T02:00:00Z,2026-12-01T05:00:00Z,NOPE,"Prof A"',
  ].join('\n');

  const r = await importSchedule(pool, Buffer.from(csv, 'utf8'), 'x', 'admin1');

  expect(r.created).toBe(0);
  expect(r.errors.map((e) => e.row)).toEqual([1, 2]);
});

test('the batch is recorded with the importing admin', async () => {
  const csv = [header, 'LAW-202,2026-12-01T02:00:00Z,2026-12-01T05:00:00Z,PHD,"Prof A"'].join('\n');
  const r = await importSchedule(pool, Buffer.from(csv, 'utf8'), 'ภาคต้น', 'admin1');
  const b = (await pool.query('select name, actor from import_batches where id = $1', [r.batchId])).rows[0];
  expect(b.name).toBe('ภาคต้น');
  expect(b.actor).toBe('admin1');
});

test('a time without an offset is read as Bangkok time, not server-local time (review fix 9)', async () => {
  const csv = [header, 'LAW-202,2026-12-01T09:00:00,2026-12-01T12:00:00,PHD,"Prof A"'].join('\n');
  const old = process.env.TZ;
  process.env.TZ = 'UTC'; // the Docker image runs in UTC; this machine is in Bangkok
  try {
    await importSchedule(pool, Buffer.from(csv, 'utf8'), 'x', 'admin1');
  } finally {
    process.env.TZ = old;
  }
  const row = (await pool.query('select start_at from sessions')).rows[0];
  expect(row.start_at.toISOString()).toBe('2026-12-01T02:00:00.000Z');
});

test("re-importing the schedule keeps a class's presenter (Review Focus 5)", async () => {
  const csv = [header, 'LAW-202,2026-12-01T02:00:00Z,2026-12-01T05:00:00Z,PHD,"Prof A"'].join('\n');
  await importSchedule(pool, Buffer.from(csv, 'utf8'), 'ภาคต้น', 'admin1');
  const p = (await pool.query(`insert into external_presenters (name, status) values ('Guest', 'APPROVED') returning id`)).rows[0].id;
  await pool.query('update sessions set external_presenter_id = $1', [p]);
  await importSchedule(pool, Buffer.from(csv, 'utf8'), 'ภาคต้น', 'admin1');
  const rows = (await pool.query('select external_presenter_id from sessions')).rows;
  expect(rows).toHaveLength(1);
  expect(rows[0].external_presenter_id).toBe(p);
});
