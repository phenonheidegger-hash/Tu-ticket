import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { createAdminHandlers } from '../../src/http/admin/index.js';
import { signSession } from '../../src/auth/session.js';
import type { Notifier, PushResult } from '../../src/line/notifier.js';

const base = 'https://app.example';
const secret = 'session-secret-for-tests-0123456789';
const now = new Date('2026-12-01T02:00:00Z');
let pool: Pool;
let stop: () => Promise<void>;
let pushes: string[] = [];
const notifier: Notifier = {
  push: async (to): Promise<PushResult> => {
    pushes.push(to);
    return { ok: true };
  },
  reply: async (): Promise<PushResult> => ({ ok: true }),
};
let ids: Record<string, string> = {};

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});
beforeEach(async () => {
  pushes = [];
  await pool.query(
    'truncate admin_audit, phone_views, staff_link_codes, events, assignments, tickets, shifts, sessions, external_presenters, import_batches, programs, staff, rooms restart identity cascade',
  );
  const mk = async (name: string, role: string, line: string | null, phone: string | null = null) =>
    (await pool.query(`insert into staff (name, role, line_user_id, phone, zones) values ($1, $2, $3, $4, '{LAW-2}') returning id`, [name, role, line, phone])).rows[0].id as string;
  ids = {
    admin: await mk('Admin', 'admin', 'U_admin'),
    sup: await mk('Sup', 'shift_supervisor', 'U_sup'),
    coord: await mk('Coord', 'coordinator', 'U_coord'),
    worker: await mk('Worker', 'staff', 'U_worker', '0812345678'),
    other: await mk('Other', 'staff', 'U_other'),
  };
});

const h = () => createAdminHandlers({ getDeps: () => ({ db: pool, notifier }), sessionSecret: secret, baseUrl: base, now: () => now });
async function as(who: string | null, path: string, init: RequestInit = {}): Promise<Request> {
  const headers = new Headers(init.headers);
  if (who) headers.set('cookie', `tl_session=${await signSession(ids[who], secret, now)}`);
  if (init.method && init.method !== 'GET') headers.set('origin', base);
  if (typeof init.body === 'string') headers.set('content-type', 'application/json');
  return new Request(`${base}${path}`, { ...init, headers });
}
const auditCount = async () => (await pool.query('select count(*)::int as n from admin_audit')).rows[0].n;

test('no session → 401; role staff → 403 on admin data', async () => {
  expect((await h().rooms.list(await as(null, '/api/admin/rooms'))).status).toBe(401);
  expect((await h().rooms.list(await as('worker', '/api/admin/rooms'))).status).toBe(403);
});

test('an admin creates and edits a room; each write leaves one audit row', async () => {
  const created = await h().rooms.create(await as('admin', '/api/admin/rooms', { method: 'POST', body: JSON.stringify({ building: 'LAW', roomNo: '210', zone: 'LAW-2', capacity: 30 }) }));
  expect(created.status).toBe(201);
  const { id } = await created.json();
  expect(await auditCount()).toBe(1);
  const patched = await h().rooms.update(await as('admin', `/api/admin/rooms/${id}`, { method: 'PATCH', body: JSON.stringify({ capacity: 40 }) }), id);
  expect(patched.status).toBe(200);
  expect(await auditCount()).toBe(2);
  const list = await (await h().rooms.list(await as('coord', '/api/admin/rooms'))).json();
  expect(list.map((r: any) => [r.roomNo, r.capacity])).toEqual([['210', 40]]);
});

test('the staff list never includes phone numbers', async () => {
  const res = await h().staff.list(await as('admin', '/api/admin/staff'));
  expect(res.status).toBe(200);
  expect(JSON.stringify(await res.json())).not.toContain('0812345678');
});

test('a coordinator reads a phone; the view is logged in phone_views and the audit log', async () => {
  const res = await h().staff.phone(await as('coord', `/api/admin/staff/${ids.worker}/phone`), ids.worker);
  expect(res.status).toBe(200);
  expect((await res.json()).phone).toBe('0812345678');
  expect((await pool.query('select viewer from phone_views')).rows).toEqual([{ viewer: ids.coord }]);
  expect((await pool.query(`select action from admin_audit`)).rows).toEqual([{ action: 'phone.view' }]);
  expect((await h().staff.phone(await as('worker', `/api/admin/staff/${ids.worker}/phone`), ids.worker)).status).toBe(403);
});

test('an admin creates a link code and gets the link URL', async () => {
  const res = await h().staff.linkCode(await as('admin', `/api/admin/staff/${ids.other}/link-code`, { method: 'POST' }), ids.other);
  expect(res.status).toBe(201);
  expect((await res.json()).url).toMatch(/^https:\/\/app\.example\/link\/[A-Za-z0-9_-]{32}$/);
});

test('shift supervisors add and delete shifts; a coordinator cannot delete one', async () => {
  const created = await h().shifts.create(await as('sup', '/api/admin/shifts', { method: 'POST', body: JSON.stringify({ staffId: ids.worker, zone: 'LAW-2', startAt: '2026-12-01T08:00:00+07:00', endAt: '2026-12-01T12:00:00+07:00' }) }));
  expect(created.status).toBe(201);
  const { id } = await created.json();
  expect((await h().shifts.remove(await as('coord', `/api/admin/shifts/${id}`, { method: 'DELETE' }), id)).status).toBe(403);
  expect((await h().shifts.remove(await as('sup', `/api/admin/shifts/${id}`, { method: 'DELETE' }), id)).status).toBe(200);
  expect((await pool.query('select count(*)::int as n from shifts')).rows[0].n).toBe(0);
});

test('an admin approves a pending presenter', async () => {
  const p = (await pool.query(`insert into external_presenters (name, status) values ('Guest', 'PENDING') returning id`)).rows[0].id;
  const res = await h().presenters.approve(await as('admin', `/api/admin/presenters/${p}/approve`, { method: 'POST' }), p);
  expect(res.status).toBe(200);
  expect((await pool.query('select status from external_presenters where id = $1', [p])).rows[0].status).toBe('APPROVED');
});

test('override assigns, pushes the card, and an unknown staff id gives a clean 409', async () => {
  const room = (await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '211', 'LAW-2') returning id`)).rows[0].id;
  const ticket = (await pool.query(`insert into tickets (room_id, reporter_type, reporter_line_id, category, status) values ($1, 'internal', 'U_r', 'AIR', 'ESCALATED') returning id`, [room])).rows[0].id;

  const ok = await h().tickets.override(await as('sup', `/api/admin/tickets/${ticket}/override`, { method: 'POST', body: JSON.stringify({ staffId: ids.worker }) }), ticket);
  expect(ok.status).toBe(200);
  expect(pushes).toEqual(['U_worker']);

  const bad = await h().tickets.override(await as('sup', `/api/admin/tickets/${ticket}/override`, { method: 'POST', body: JSON.stringify({ staffId: '00000000-0000-0000-0000-000000000000' }) }), ticket);
  expect(bad.status).toBe(409);
  const text = await bad.text();
  expect(text).not.toContain('violates');
  expect(text).toContain('ไม่พบเจ้าหน้าที่');
});

test('an admin uploads a schedule file as multipart form data', async () => {
  await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '202', 'LAW-2')`);
  const form = new FormData();
  form.set('batchName', 'ภาคต้น');
  form.set('file', new Blob(['room_code,start_at,end_at,program_code,instructor_name\nLAW-202,2026-12-01T09:00:00,2026-12-01T12:00:00,,"Prof A"'], { type: 'text/csv' }), 'schedule.csv');
  const res = await h().importSchedule(await as('admin', '/api/admin/import', { method: 'POST', body: form }));
  expect(res.status).toBe(200);
  expect((await res.json()).created).toBe(1);
});

test('KPI of my own: a staff role sees only their figures; a bad month is 400', async () => {
  const res = await h().me.kpi(await as('worker', '/api/admin/me/kpi?month=2026-12'));
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.staffId).toBe(ids.worker);
  expect(body.kpi.accepted).toBe(0);
  expect((await h().me.kpi(await as('worker', '/api/admin/me/kpi?month=12-2026'))).status).toBe(400);
});

test('a shift outside 07:00–21:00 Bangkok (the cron hours) is refused', async () => {
  const mkShift = async (startAt: string, endAt: string) =>
    (await h().shifts.create(await as('sup', '/api/admin/shifts', { method: 'POST', body: JSON.stringify({ staffId: ids.worker, zone: 'LAW-2', startAt, endAt }) }))).status;
  expect(await mkShift('2026-12-01T18:00:00+07:00', '2026-12-01T22:00:00+07:00')).toBe(400);
  expect(await mkShift('2026-12-01T06:30:00+07:00', '2026-12-01T09:00:00+07:00')).toBe(400);
  expect(await mkShift('2026-12-01T20:00:00+07:00', '2026-12-02T08:00:00+07:00')).toBe(400);
  expect(await mkShift('2026-12-01T07:00:00+07:00', '2026-12-01T21:00:00+07:00')).toBe(201);
});

test('the staff edit form (PATCH) suspends a coordinator, whose next request is refused', async () => {
  const body = JSON.stringify({ role: 'coordinator', status: 'SUSPENDED', zones: ['LAW-2'] });
  expect((await h().staff.update(await as('coord', `/api/admin/staff/${ids.coord}`, { method: 'PATCH', body }), ids.coord)).status).toBe(403);
  expect((await h().staff.update(await as('admin', `/api/admin/staff/${ids.coord}`, { method: 'PATCH', body }), ids.coord)).status).toBe(200);
  expect((await h().staff.list(await as('coord', '/api/admin/staff'))).status).toBe(401);
});
