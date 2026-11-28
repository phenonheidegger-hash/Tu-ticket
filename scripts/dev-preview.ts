// Dev only: starts a throwaway PostgreSQL with demo data and prints what `next dev`
// needs, plus session cookies to view the admin web as two roles. Nothing here is
// used in production. Usage: npx tsx scripts/dev-preview.ts
import EmbeddedPostgres from 'embedded-postgres';
import { mkdtempSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client, Pool } from 'pg';
import { runMigrations } from '../src/db/migrate.js';
import { signSession } from '../src/auth/session.js';

const SESSION_SECRET = 'dev-preview-session-secret-0123456789';

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });

async function main() {
  const port = await freePort();
  const pg = new EmbeddedPostgres({
    databaseDir: mkdtempSync(path.join(tmpdir(), 'pgdata-preview-')),
    user: 'postgres',
    password: 'devpw',
    port,
    persistent: false,
    onLog: () => {},
    onError: () => {},
  });
  await pg.initialise();
  await pg.start();
  const admin = new Client({ connectionString: `postgres://postgres:devpw@localhost:${port}/postgres` });
  await admin.connect();
  await admin.query(`create database app encoding 'UTF8' template template0`);
  await admin.end();
  const url = `postgres://postgres:devpw@localhost:${port}/app`;
  const db = new Pool({ connectionString: url });
  await runMigrations(db);

  const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10); // Bangkok date
  const at = (hhmm: string) => `${today}T${hhmm}:00+07:00`;
  const one = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows[0]?.id as string;

  const r211 = await one(`insert into rooms (building, room_no, floor, zone, capacity, equipment) values ('LAW', '211', 2, 'LAW-2', 30, 'โปรเจคเตอร์ คอม ไมค์ 2 แอร์ 2') returning id`);
  const r305 = await one(`insert into rooms (building, room_no, floor, zone, capacity) values ('LAW', '305', 3, 'LAW-3', 60) returning id`);
  const llb = await one(`insert into programs (code, name) values ('LLB', 'นิติศาสตรบัณฑิต') returning id`);
  const phd = await one(`insert into programs (code, name) values ('PHD', 'ปริญญาเอก') returning id`);
  const adminId = await one(`insert into staff (name, role, line_user_id, zones) values ('ผู้ดูแล ระบบ', 'admin', 'U_admin', '{}') returning id`);
  const sup = await one(`insert into staff (name, role, line_user_id, zones) values ('สมศรี หัวหน้าเวร', 'shift_supervisor', 'U_sup', '{LAW-2,LAW-3}') returning id`);
  const somchai = await one(`insert into staff (name, role, phone, line_user_id, zones) values ('สมชาย ใจดี', 'staff', '0812345678', 'U_somchai', '{LAW-2}') returning id`);
  await one(`insert into staff (name, role, zones) values ('มานี มีสุข', 'staff', '{LAW-3}') returning id`);
  await db.query(`insert into shifts (staff_id, zone, start_at, end_at) values ($1, 'LAW-2', $2, $3), ($4, 'LAW-2', $5, $6)`, [
    somchai, at('08:00'), at('12:00'), sup, at('13:00'), at('17:00'),
  ]);
  await db.query(`insert into sessions (room_id, program_id, start_at, end_at, instructor_name) values ($1, $2, $3, $4, 'อ.วิชัย'), ($5, $6, $7, $8, 'ศ.ดร.ปรีชา')`, [
    r211, llb, at('09:00'), at('10:30'), r305, phd, at('13:00'), at('15:00'),
  ]);
  const t1 = await one(`insert into tickets (room_id, reporter_type, reporter_line_id, category, status) values ($1, 'internal', 'U_s', 'MIC', 'NOTIFIED') returning id`, [r211]);
  await db.query(`insert into assignments (ticket_id, staff_id, status, sent_at) values ($1, $2, 'SENT', now())`, [t1, somchai]);
  await db.query(`insert into tickets (room_id, reporter_type, reporter_line_id, category, urgency, status) values ($1, 'internal', 'U_s', 'AIR', 'urgent', 'ESCALATED')`, [r305]);
  await db.query(`insert into external_presenters (name, contact, status) values ('ผศ.ดร.วิทยากร ภายนอก', 'guest@example.org', 'PENDING')`);
  // Round 2: a category bring list, symptom notes, and an approved presenter with a class.
  await db.query(`update categories set bring = '{สาย LAN,เราเตอร์สำรอง,โน้ตบุ๊กทดสอบ}' where code = 'internet'`);
  const t3 = await one(`insert into tickets (room_id, reporter_type, reporter_line_id, category, status) values ($1, 'internal', 'U_s2', 'internet', 'NOTIFIED') returning id`, [r211]);
  await db.query(`insert into ticket_notes (ticket_id, reporter_line_id, text) values ($1, 'U_s2', 'เน็ตหลุดทั้งห้อง wifi ขึ้นแต่เข้าเว็บไม่ได้ ลองรีสตาร์ทเครื่องแล้ว'), ($1, 'U_s3', 'ต่อสาย LAN ก็ไม่ได้')`, [t3]);
  const guest = await one(`insert into external_presenters (name, contact, status, line_user_id) values ('อ.ภายนอก ทดสอบ', 'line', 'APPROVED', 'U_guest') returning id`);
  await db.query(`update sessions set external_presenter_id = $1 where room_id = $2`, [guest, r305]);

  const now = new Date();
  const out = {
    DATABASE_URL: url,
    SESSION_SECRET,
    adminCookie: await signSession(adminId, SESSION_SECRET, now),
    staffCookie: await signSession(somchai, SESSION_SECRET, now),
  };
  writeFileSync(path.join(process.cwd(), '.superpowers', 'preview.json'), JSON.stringify(out, null, 2));
  console.log('preview database ready; details in .superpowers/preview.json');
  process.on('SIGINT', async () => {
    await db.end();
    await pg.stop();
    process.exit(0);
  });
  await new Promise(() => {});
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
