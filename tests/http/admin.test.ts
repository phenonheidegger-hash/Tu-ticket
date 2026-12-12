import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { createAdminHandlers } from '../../src/http/admin/index.js';
import { signSession } from '../../src/auth/session.js';
import type { Notifier, PushResult } from '../../src/line/notifier.js';
import { consumeLinkCode } from '../../src/auth/linkCodes.js';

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

test('coordinators add, suspend and reinstate presenters; role staff gets 403', async () => {
  const post = (who: string, body: object) => as(who, '/api/admin/presenters', { method: 'POST', body: JSON.stringify(body) });
  expect((await h().presenters.create(await post('worker', { name: 'X' }))).status).toBe(403);
  expect((await h().presenters.create(await post('coord', { name: '  ' }))).status).toBe(400);
  const created = await h().presenters.create(await post('coord', { name: 'ผศ.ดร.วิทยากร', contact: 'guest@example.com' }));
  expect(created.status).toBe(201);
  const { id } = await created.json();
  expect((await pool.query('select status from external_presenters where id = $1', [id])).rows[0].status).toBe('PENDING');

  const patch = async (who: string, body: object) =>
    (await h().presenters.update(await as(who, `/api/admin/presenters/${id}`, { method: 'PATCH', body: JSON.stringify(body) }), id)).status;
  expect(await patch('coord', { status: 'SUSPENDED' })).toBe(200);
  expect((await pool.query('select status from external_presenters where id = $1', [id])).rows[0].status).toBe('SUSPENDED');
  expect(await patch('coord', { status: 'APPROVED' })).toBe(200);
  expect(await patch('coord', { status: 'PENDING' })).toBe(400);
  expect(await patch('worker', { status: 'SUSPENDED' })).toBe(403);
  const actions = (await pool.query(`select action from admin_audit order by at`)).rows.map((r) => r.action);
  expect(actions).toEqual(['presenter.create', 'presenter.update', 'presenter.update']);

  const link = await h().presenters.linkCode(await as('coord', `/api/admin/presenters/${id}/link-code`, { method: 'POST' }), id);
  expect(link.status).toBe(201);
  expect((await link.json()).url).toMatch(/^https:\/\/app\.example\/link\/[A-Za-z0-9_-]{32}$/);
});

test("assigning a class sets its presenter; unassigning another presenter's class changes nothing", async () => {
  const room = (await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '206', 'LAW-2') returning id`)).rows[0].id;
  const p1 = (await pool.query(`insert into external_presenters (name, status) values ('P1', 'APPROVED') returning id`)).rows[0].id;
  const p2 = (await pool.query(`insert into external_presenters (name, status) values ('P2', 'APPROVED') returning id`)).rows[0].id;
  const s = (
    await pool.query(`insert into sessions (room_id, start_at, end_at) values ($1, '2026-12-03T02:00:00Z', '2026-12-03T04:00:00Z') returning id`, [room])
  ).rows[0].id;
  const call = async (method: 'POST' | 'DELETE', presenter: string, sessionId: string) => {
    const req = await as('coord', `/api/admin/presenters/${presenter}/sessions`, { method, body: JSON.stringify({ sessionId }) });
    return (method === 'POST' ? await h().presenters.assignSession(req, presenter) : await h().presenters.unassignSession(req, presenter)).status;
  };
  const owner = async () => (await pool.query('select external_presenter_id from sessions where id = $1', [s])).rows[0].external_presenter_id;

  expect(await call('POST', p1, s)).toBe(200);
  expect(await owner()).toBe(p1);
  expect(await call('DELETE', p2, s)).toBe(404);
  expect(await owner()).toBe(p1);
  expect(await call('DELETE', p1, s)).toBe(200);
  expect(await owner()).toBeNull();
  expect(await call('POST', p1, '00000000-0000-4000-8000-000000000000')).toBe(404);

  const list = await h().presenters.sessions(
    await as('coord', `/api/admin/presenters/${p1}/sessions?from=2026-12-01T00:00:00Z&to=2026-12-15T00:00:00Z`),
    p1,
  );
  expect(list.status).toBe(200);
  const rows = await list.json();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ id: s, room: 'LAW-206', presenterId: null });
});

test('the class list refuses ranges longer than 2 months', async () => {
  const p = (await pool.query(`insert into external_presenters (name) values ('P') returning id`)).rows[0].id;
  const res = await h().presenters.sessions(
    await as('coord', `/api/admin/presenters/${p}/sessions?from=2026-12-01T00:00:00Z&to=2027-03-01T00:00:00Z`),
    p,
  );
  expect(res.status).toBe(400);
});

describe('categories', () => {
  afterEach(async () => {
    await pool.query(`delete from categories where code not in ('computer', 'facility', 'internet', 'other')`);
    await pool.query(`update categories set bring = '{}', active = true`);
    await pool.query(`update categories set label = 'internet' where code = 'internet'`);
  });
  const patch = async (who: string, code: string, body: object) =>
    h().categories.update(await as(who, `/api/admin/categories/${code}`, { method: 'PATCH', body: JSON.stringify(body) }), code);

  test("admins edit a category's bring list; coordinators can only read", async () => {
    expect((await h().categories.list(await as('coord', '/api/admin/categories'))).status).toBe(200);
    expect((await patch('coord', 'internet', { bring: ['สาย LAN'] })).status).toBe(403);
    expect((await patch('admin', 'internet', { bring: ['สาย LAN', 'เราเตอร์สำรอง'], label: 'อินเทอร์เน็ต' })).status).toBe(200);
    const list = await (await h().categories.list(await as('admin', '/api/admin/categories'))).json();
    expect(list.find((c: { code: string }) => c.code === 'internet')).toMatchObject({ label: 'อินเทอร์เน็ต', bring: ['สาย LAN', 'เราเตอร์สำรอง'] });
    expect((await pool.query(`select action from admin_audit`)).rows.map((r) => r.action)).toEqual(['category.update']);
    expect((await h().categories.list(await as('worker', '/api/admin/categories'))).status).toBe(403);
  });

  test('the bring list is trimmed, blank lines dropped, and capped at 20 items of 80 characters', async () => {
    expect((await patch('admin', 'computer', { bring: ['  สาย HDMI  ', '', '   ', 'อะแดปเตอร์'] })).status).toBe(200);
    expect((await pool.query(`select bring from categories where code = 'computer'`)).rows[0].bring).toEqual(['สาย HDMI', 'อะแดปเตอร์']);
    expect((await patch('admin', 'computer', { bring: Array.from({ length: 21 }, (_, i) => `x${i}`) })).status).toBe(400);
    expect((await patch('admin', 'computer', { bring: ['ก'.repeat(81)] })).status).toBe(400);
    expect((await patch('admin', 'computer', { bring: 'not a list' })).status).toBe(400);
  });

  test('the other category cannot be switched off; others can', async () => {
    expect((await patch('admin', 'other', { active: false })).status).toBe(400);
    expect((await patch('admin', 'facility', { active: false })).status).toBe(200);
    expect((await patch('admin', 'nope', { active: false })).status).toBe(404);
  });

  test('a new category code must match the pattern and be unique', async () => {
    const create = async (body: object) =>
      (await h().categories.create(await as('admin', '/api/admin/categories', { method: 'POST', body: JSON.stringify(body) }))).status;
    expect(await create({ code: 'Audio Visual', label: 'ภาพและเสียง' })).toBe(400);
    expect(await create({ code: 'av', label: '' })).toBe(400);
    expect(await create({ code: 'av', label: 'ภาพและเสียง', bring: ['รีโมท'], sortOrder: 5 })).toBe(201);
    expect(await create({ code: 'av', label: 'ซ้ำ' })).toBe(409);
    expect((await pool.query(`select label, bring, sort_order from categories where code = 'av'`)).rows[0]).toEqual({
      label: 'ภาพและเสียง',
      bring: ['รีโมท'],
      sort_order: 5,
    });
  });
});

test("suspending a presenter cancels their unused link, so it cannot reinstate them", async () => {
  const p = (await pool.query(`insert into external_presenters (name) values ('X') returning id`)).rows[0].id;
  const link = await (await h().presenters.linkCode(await as('coord', `/api/admin/presenters/${p}/link-code`, { method: 'POST' }), p)).json();
  const code = String(link.url).split('/link/')[1];
  await h().presenters.update(await as('coord', `/api/admin/presenters/${p}`, { method: 'PATCH', body: JSON.stringify({ status: 'SUSPENDED' }) }), p);
  expect(await consumeLinkCode(pool, code, 'U_wrong_person', now)).toBe('USED');
  expect((await pool.query('select status, line_user_id from external_presenters where id = $1', [p])).rows[0]).toEqual({
    status: 'SUSPENDED',
    line_user_id: null,
  });
});

test('anyone signed in sets their own position (ตำแหน่ง), and only their own; admins see it in the staff list', async () => {
  const res = await h().me.update(await as('worker', '/api/admin/me', { method: 'PATCH', body: JSON.stringify({ position: ' แม่บ้าน ', role: 'admin', id: ids.admin }) }));
  expect(res.status).toBe(200);
  const rows = (await pool.query(`select id, role, position from staff where position is not null`)).rows;
  expect(rows).toEqual([{ id: ids.worker, role: 'staff', position: 'แม่บ้าน' }]); // role and id in the body are ignored
  const list = await (await h().staff.list(await as('admin', '/api/admin/staff'))).json();
  expect(list.find((s: any) => s.id === ids.worker).position).toBe('แม่บ้าน');
  expect((await h().me.update(await as('worker', '/api/admin/me', { method: 'PATCH', body: JSON.stringify({ position: 'x'.repeat(101) }) }))).status).toBe(400);
  expect((await h().me.update(await as(null, '/api/admin/me', { method: 'PATCH', body: JSON.stringify({ position: 'ช่าง' }) }))).status).toBe(401);
});

test('a room booker (ผู้จองห้อง) may upload the booking file but not read admin data', async () => {
  ids.booker = (await pool.query(`insert into staff (name, role, line_user_id) values ('Head', 'booker', 'U_head') returning id`)).rows[0].id;
  await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '202', 'LAW-2')`);
  const form = new FormData();
  form.set('batchName', 'ธ.ค.');
  form.set('file', new Blob(['room_code,start_at,end_at,program_code,instructor_name\nLAW-202,2026-12-01T09:00:00,2026-12-01T12:00:00,,"Prof A"'], { type: 'text/csv' }), 'schedule.csv');
  expect((await h().importSchedule(await as('booker', '/api/admin/import', { method: 'POST', body: form }))).status).toBe(200);
  expect((await h().rooms.list(await as('booker', '/api/admin/rooms'))).status).toBe(403);
  expect((await h().staff.list(await as('booker', '/api/admin/staff'))).status).toBe(403);
  expect((await h().importSchedule(await as('worker', '/api/admin/import', { method: 'POST', body: form }))).status).toBe(403);
});
