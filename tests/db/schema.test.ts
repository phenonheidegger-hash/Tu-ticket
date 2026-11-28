import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';

let pool: Pool;
let stop: () => Promise<void>;

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});

async function insertEventFixture(db: Pool): Promise<string> {
  const room = await db.query(
    `insert into rooms (building, room_no, zone) values ('LAW', '201', 'LAW-2') returning id`,
  );
  const ticket = await db.query(
    `insert into tickets (room_id, reporter_type, reporter_line_id, category)
     values ($1, 'internal', 'U_reporter', 'AIR') returning id`,
    [room.rows[0].id],
  );
  const ev = await db.query(
    `insert into events (ticket_id, actor, action) values ($1, 'system', 'CREATED') returning id`,
    [ticket.rows[0].id],
  );
  return String(ev.rows[0].id);
}

test('creates all spec tables', async () => {
  const names = (
    await pool.query(`select table_name from information_schema.tables where table_schema = 'public'`)
  ).rows.map((r) => r.table_name);
  for (const t of [
    'rooms', 'programs', 'sessions', 'staff', 'external_presenters', 'shifts',
    'tickets', 'assignments', 'events', 'phone_views', 'import_batches', 'room_visits',
  ]) {
    expect(names).toContain(t);
  }
});

test('events rejects UPDATE and DELETE', async () => {
  const id = await insertEventFixture(pool);
  await expect(pool.query(`update events set action = 'X' where id = $1`, [id])).rejects.toThrow(
    /append-only/,
  );
  await expect(pool.query(`delete from events where id = $1`, [id])).rejects.toThrow(/append-only/);
});
