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

// Round 3: the faculty's booking workbook (.xlsx) is imported as it is.
async function bookingXlsx(rows: unknown[][]): Promise<Buffer> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('ธ.ค. 2569');
  ws.addRow(['วันที่', 'เวลาเริ่มต้น', 'เวลาสิ้นสุด', 'ชื่อห้อง', 'อุปกรณ์', 'หัวข้อ', 'ชื่อผู้จอง']);
  rows.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

test('a booking workbook creates its sessions, adds rooms it does not know with a floor zone, and keeps topic and booker', async () => {
  await pool.query(`insert into rooms (building, room_no, zone) values ('', '211', 'ชั้น 2')`);
  const file = await bookingXlsx([
    ['4-ธ.ค.-69', 'เวลา 08:00 น.', 'เวลา 13:00 น.', '211', '', 'สัมมนา ป.โท', 'ดาราวรรณ'],
    ['4-ธ.ค.-69', 'เวลา 13:30 น.', 'เวลา 16:30 น.', '221 (ห้องสัมผัส พึ่งประดิษฐ์)', '', 'ประชุม', 'นภัค'],
    ['4-ธ.ค.-69', 'เวลา 08:00 น.', 'เวลา 20:30 น.', '4050', '', 'ตรวจสอบบัญชี', 'จุฑามาส'],
    ['4-ธ.ค.-69', 'เวลา 17:00 น.', 'เวลา 09:00 น.', '211', '', 'ผิด', 'นภัค'],
  ]);

  const r = await importSchedule(pool, file, 'ธ.ค. 2569', 'admin1');

  expect(r.created).toBe(3);
  expect(r.errors).toEqual([{ row: 5, message: 'เวลาสิ้นสุดต้องหลังเวลาเริ่มต้น' }]);
  expect(r.roomsCreated).toEqual(['221 (ห้องสัมผัส พึ่งประดิษฐ์)', '4050']);
  const rooms = (await pool.query(`select code, zone, floor from rooms where building = '' order by code`)).rows;
  expect(rooms).toEqual([
    { code: '211', zone: 'ชั้น 2', floor: null },
    { code: '221 (ห้องสัมผัส พึ่งประดิษฐ์)', zone: 'ชั้น 2', floor: 2 },
    { code: '4050', zone: 'อื่น ๆ', floor: null },
  ]);
  const s = (
    await pool.query(`select s.title, s.instructor_name, s.start_at from sessions s join rooms r on r.id = s.room_id where r.code = '211'`)
  ).rows[0];
  expect(s).toEqual({ title: 'สัมมนา ป.โท', instructor_name: 'ดาราวรรณ', start_at: new Date('2026-12-04T01:00:00Z') });

  // Importing the same workbook again adds nothing.
  const again = await importSchedule(pool, file, 'ธ.ค. 2569 ซ้ำ', 'admin1');
  expect(again).toMatchObject({ created: 0, skipped: 3, roomsCreated: [] });
});

test('a workbook with no bookings in it is refused rather than imported as empty', async () => {
  await expect(importSchedule(pool, await bookingXlsx([]), 'ว่าง', 'admin1')).rejects.toThrow();
});
