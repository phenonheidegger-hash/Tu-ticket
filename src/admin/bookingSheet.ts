import ExcelJS from 'exceljs';

// Reads the faculty's room booking workbook: blocks of
// วันที่ | เวลาเริ่มต้น | เวลาสิ้นสุด | ชื่อห้อง | อุปกรณ์ | หัวข้อ | ชื่อผู้จอง
// separated by day headers, บ่าย/เย็น rows and notes. A row is a booking when its
// first cell is a date; any other row is skipped, except that a row with only a
// topic continues the previous booking's topic.

export interface BookingRow {
  row: number; // sheet row number, as Excel shows it
  room: string;
  start: Date;
  end: Date;
  title: string | null;
  booker: string | null;
}

const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

type Ymd = [number, number, number];

function cellValue(v: ExcelJS.CellValue): unknown {
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v) return v.result;
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('text' in v) return v.text;
  }
  return v;
}

const text = (v: unknown): string => (v == null ? '' : String(v instanceof Date ? '' : v).trim());

// 4-ธ.ค.-69 (Buddhist year, 2 or 4 digits), or a real Excel date.
function toYmd(v: unknown): Ymd | null {
  if (v instanceof Date) return [v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate()];
  if (typeof v === 'number' && v > 1000) {
    const d = new Date(EXCEL_EPOCH + Math.floor(v) * 86400_000);
    return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
  }
  const m = /^(\d{1,2})\s*-?\s*([ก-๙.]+)\s*-?\s*(\d{2}|\d{4})$/.exec(text(v));
  if (!m) return null;
  const month = TH_MONTHS.indexOf(m[2]) + 1;
  if (!month) return null;
  const be = m[3].length === 2 ? 2500 + Number(m[3]) : Number(m[3]);
  return [be - 543, month, Number(m[1])];
}

// เวลา 13:30 น., 13.30, or a real Excel time.
function toMinutes(v: unknown): number | null {
  if (v instanceof Date) return v.getUTCHours() * 60 + v.getUTCMinutes();
  if (typeof v === 'number' && v >= 0 && v < 1) return Math.round(v * 1440);
  const m = /(\d{1,2})[:.](\d{2})/.exec(text(v));
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

// Bangkok is UTC+7 all year.
const bangkok = ([y, mo, d]: Ymd, minutes: number) => new Date(Date.UTC(y, mo - 1, d, 0, minutes - 7 * 60));

export async function parseBookingSheet(file: Buffer): Promise<{ rows: BookingRow[]; errors: { row: number; message: string }[] }> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(file as unknown as ArrayBuffer);
  const rows: BookingRow[] = [];
  const errors: { row: number; message: string }[] = [];

  // The how-to sheet holds an example row that is not a booking.
  for (const ws of wb.worksheets.filter((w) => w.name.trim() !== 'วิธีกรอก')) {
    let last: BookingRow | null = null;
    ws.eachRow((r, n) => {
      const c = (i: number) => cellValue(r.getCell(i).value);
      const day = toYmd(c(1));
      if (!day) {
        // A wrapped topic continues on a row with nothing but the topic.
        const more = text(c(6));
        if (last && more && [1, 2, 3, 4, 7].every((i) => text(c(i)) === '')) last.title = `${last.title ?? ''} ${more}`.trim();
        else last = null;
        return;
      }
      last = null;
      const from = toMinutes(c(2));
      const to = toMinutes(c(3));
      const room = text(c(4));
      if (from === null || to === null) return void errors.push({ row: n, message: 'อ่านเวลาเริ่มหรือเวลาสิ้นสุดไม่ได้' });
      if (to <= from) return void errors.push({ row: n, message: 'เวลาสิ้นสุดต้องหลังเวลาเริ่มต้น' });
      if (!room) return void errors.push({ row: n, message: 'ไม่มีชื่อห้อง' });
      last = { row: n, room, start: bangkok(day, from), end: bangkok(day, to), title: text(c(6)) || null, booker: text(c(7)) || null };
      rows.push(last);
    });
  }
  return { rows, errors };
}

// A new room's zone: its floor, from a 3-digit room number ("211", "221 (…)").
// Anything else (4050, named rooms) goes to อื่น ๆ until an admin sets it.
export function roomZone(name: string): { zone: string; floor: number | null } {
  const m = /^(\d)\d{2}(?!\d)/.exec(name);
  return m ? { zone: `ชั้น ${m[1]}`, floor: Number(m[1]) } : { zone: 'อื่น ๆ', floor: null };
}
