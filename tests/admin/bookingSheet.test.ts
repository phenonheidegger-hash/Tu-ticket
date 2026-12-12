import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { expect, test } from 'vitest';
import { parseBookingSheet, roomZone } from '../../src/admin/bookingSheet.js';

// A day block laid out like the faculty's booking sheet.
async function sheet(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('ธ.ค. 2569');
  ws.addRow(['วันศุกร์ที่ 4 ธันวาคม 2569']);
  ws.mergeCells('A1:G1');
  ws.addRow(['วันที่', 'เวลาเริ่มต้น', 'เวลาสิ้นสุด', 'ชื่อห้อง', 'อุปกรณ์', 'หัวข้อ', 'ชื่อผู้จอง']);
  // Real Excel date and times, as exceljs stores them
  ws.addRow([new Date(Date.UTC(2026, 11, 4)), new Date(Date.UTC(1899, 11, 30, 7)), new Date(Date.UTC(1899, 11, 30, 19)), '414', 'เครื่องคอมพิวเตอร์', 'ทำข้อสอบภาค 1/2569', 'นภัค']);
  ws.addRow(['บ่าย']);
  // Typed as text, as in the screenshots; the topic wraps onto the next row
  ws.addRow(['4-ธ.ค.-69', 'เวลา 13:30 น.', 'เวลา 16:30 น.', '221 (ห้องสัมผัส พึ่งประดิษฐ์)', '', 'โครงการอบรม', 'เดชาวัต']);
  ws.addRow(['', '', '', '', '', 'วันที่ 3', '']);
  ws.addRow(['4-ธ.ค.-69', 'เวลา 17:00 น.', 'เวลา 9:00 น.', '301', '', 'สอบ', 'นภัค']); // ends before it starts
  ws.addRow(['4-ธ.ค.-69', 'เวลา 17:00 น.', 'เวลา 21:00 น.', '', '', 'ไม่มีห้อง', 'นภัค']);
  ws.addRow(['**ให้แม่บ้านมาปฏิบัติงานในวัน เวลาและสถานที่']);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

test('reads bookings typed as Excel dates or as Thai text, in Bangkok time', async () => {
  const { rows } = await parseBookingSheet(await sheet());
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({
    room: '414',
    start: new Date('2026-12-04T00:00:00Z'), // 07:00 Bangkok
    end: new Date('2026-12-04T12:00:00Z'),
    booker: 'นภัค',
    title: 'ทำข้อสอบภาค 1/2569',
  });
  expect(rows[1]).toMatchObject({
    room: '221 (ห้องสัมผัส พึ่งประดิษฐ์)',
    start: new Date('2026-12-04T06:30:00Z'),
    end: new Date('2026-12-04T09:30:00Z'),
    title: 'โครงการอบรม วันที่ 3', // the wrapped line is joined
  });
});

test('skips day headers, column headers, บ่าย/เย็น and notes, and reports bad booking rows by sheet row', async () => {
  const { errors } = await parseBookingSheet(await sheet());
  expect(errors).toEqual([
    { row: 7, message: 'เวลาสิ้นสุดต้องหลังเวลาเริ่มต้น' },
    { row: 8, message: 'ไม่มีชื่อห้อง' },
  ]);
});

test('a file that is not Excel is refused', async () => {
  await expect(parseBookingSheet(Buffer.from('room_code,start_at'))).rejects.toThrow();
});

test('rooms get a zone by floor from their number; named rooms go to อื่น ๆ', () => {
  expect(roomZone('211')).toEqual({ zone: 'ชั้น 2', floor: 2 });
  expect(roomZone('221 (ห้องสัมผัส พึ่งประดิษฐ์)')).toEqual({ zone: 'ชั้น 2', floor: 2 });
  expect(roomZone('4050')).toEqual({ zone: 'อื่น ๆ', floor: null });
  expect(roomZone('จิตติ ติงศภัทิย์')).toEqual({ zone: 'อื่น ๆ', floor: null });
});

test('the sample December sheet reads cleanly', async () => {
  const dir = join(process.cwd(), 'docs/samples');
  const file = readdirSync(dir).find((f) => f.endsWith('.xlsx'))!;
  const { rows, errors } = await parseBookingSheet(readFileSync(join(dir, file)));
  expect(errors).toEqual([]);
  expect(rows).toHaveLength(45); // the example row on the วิธีกรอก sheet is not counted
  expect(new Set(rows.map((r) => r.room)).size).toBe(14);
});
