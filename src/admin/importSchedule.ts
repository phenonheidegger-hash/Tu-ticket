import type { Pool } from 'pg';
import { parseCsv } from './csv.js';

export const SCHEDULE_COLUMNS = ['room_code', 'start_at', 'end_at', 'program_code', 'instructor_name'];

// A time with no offset is school (Bangkok, UTC+7) time. Without this, the server's
// own time zone decides, and a UTC container shifts every class by 7 hours.
export function parseSchoolTime(raw: string): Date {
  const hasOffset = /(Z|[+-]\d{2}:?\d{2})$/i.test(raw);
  return new Date(hasOffset ? raw : `${raw}+07:00`);
}

export interface ImportResult {
  batchId: string;
  created: number;
  skipped: number;
  conflicts: { row: number; roomId: string; overlapsSessionId: string }[];
  errors: { row: number; message: string }[];
}

// Imports a schedule export (CSV). Row numbers are 1-based and count data rows only.
// - room_code is matched to rooms as "<building>-<room_no>"
// - an exact duplicate (same room, start, end) is skipped
// - a row overlapping an existing session in the same room is a conflict and is not stored
// - a row with a bad time, unknown room or unknown program is an error and is not stored
// Everything else is stored in one transaction.
export async function importSchedule(
  db: Pool,
  file: Buffer,
  batchName: string,
  actor: string,
): Promise<ImportResult> {
  const rows = parseCsv(file.toString('utf8')).filter((r) => r.some((c) => c.trim() !== ''));
  const [header, ...data] = rows;
  if (!header || header.map((h) => h.trim()).join(',') !== SCHEDULE_COLUMNS.join(',')) {
    throw new Error(`unexpected header; expected ${SCHEDULE_COLUMNS.join(',')}`);
  }

  const batch = await db.query<{ id: string }>(
    'insert into import_batches (name, actor) values ($1, $2) returning id',
    [batchName, actor],
  );
  const batchId = String(batch.rows[0].id);

  const client = await db.connect();
  const result: ImportResult = { batchId, created: 0, skipped: 0, conflicts: [], errors: [] };
  try {
    await client.query('begin');
    const rooms = new Map<string, string>(
      (await client.query(`select id, building || '-' || room_no as code from rooms`)).rows.map((r) => [
        r.code,
        String(r.id),
      ]),
    );
    const programs = new Map<string, string>(
      (await client.query('select id, code from programs')).rows.map((r) => [r.code, String(r.id)]),
    );

    for (let i = 0; i < data.length; i++) {
      const row = i + 1;
      const [roomCode, startRaw, endRaw, programCode, instructor] = data[i].map((c) => c.trim());
      const start = parseSchoolTime(startRaw);
      const end = parseSchoolTime(endRaw);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
        result.errors.push({ row, message: 'invalid start or end time' });
        continue;
      }
      const roomId = rooms.get(roomCode);
      if (!roomId) {
        result.errors.push({ row, message: `unknown room ${roomCode}` });
        continue;
      }
      const programId = programCode ? programs.get(programCode) : undefined;
      if (programCode && !programId) {
        result.errors.push({ row, message: `unknown program ${programCode}` });
        continue;
      }

      const dup = await client.query(
        `select 1 from sessions where room_id = $1 and start_at = $2 and end_at = $3`,
        [roomId, start, end],
      );
      if (dup.rowCount) {
        result.skipped++;
        continue;
      }

      const overlap = await client.query(
        `select id from sessions where room_id = $1 and start_at < $3 and end_at > $2 limit 1`,
        [roomId, start, end],
      );
      if (overlap.rowCount) {
        result.conflicts.push({ row, roomId, overlapsSessionId: String(overlap.rows[0].id) });
        continue;
      }

      await client.query(
        `insert into sessions (room_id, program_id, start_at, end_at, instructor_name, import_batch_id)
         values ($1, $2, $3, $4, $5, $6)`,
        [roomId, programId ?? null, start, end, instructor || null, batchId],
      );
      result.created++;
    }
    await client.query('commit');
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
  return result;
}
