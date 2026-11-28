import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { createAuthHandlers } from '../../src/http/auth.js';
import { getCurrentUser, requireUser } from '../../src/auth/currentUser.js';
import { createLinkCode, createPresenterLinkCode } from '../../src/auth/linkCodes.js';
import { signSession } from '../../src/auth/session.js';

const base = 'https://app.example';
const secret = 'session-secret-for-tests-0123456789';
const now = new Date('2026-12-01T02:00:00Z');
let pool: Pool;
let stop: () => Promise<void>;

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});
beforeEach(async () => {
  await pool.query('truncate staff_link_codes, staff, external_presenters restart identity cascade');
  await pool.query(`insert into staff (name, line_user_id, role) values
    ('Admin', 'U_admin', 'admin'), ('Worker', 'U_staffrole', 'staff')`);
  await pool.query(`insert into staff (name, role) values ('NewHire', 'staff')`);
});

// Fake LINE: the token endpoint returns an id token naming the user, and the verify
// endpoint returns that user with the nonce from the authorize request.
function fakeLine(lineUserId: string, nonce: () => string) {
  return async (url: string | URL | Request) => {
    const u = String(url);
    if (u.endsWith('/oauth2/v2.1/token')) return Response.json({ id_token: `IDT-${lineUserId}` });
    if (u.endsWith('/oauth2/v2.1/verify')) return Response.json({ sub: lineUserId, nonce: nonce() });
    return new Response('?', { status: 404 });
  };
}

function setup(lineUserId: string) {
  let nonce = '';
  const auth = createAuthHandlers({
    getDb: () => pool,
    sessionSecret: secret,
    baseUrl: base,
    login: { channelId: 'CID', channelSecret: 'CSECRET', redirectUri: `${base}/auth/line/callback` },
    fetchFn: fakeLine(lineUserId, () => nonce) as typeof fetch,
    now: () => now,
  });
  async function startLogin(linkCode?: string) {
    const res = linkCode ? await auth.link(new Request(`${base}/link/${linkCode}`), linkCode) : await auth.login(new Request(`${base}/auth/line/login`));
    const loc = new URL(res.headers.get('location')!);
    nonce = loc.searchParams.get('nonce')!;
    const cookie = res.headers.get('set-cookie')!.split(';')[0];
    return { state: loc.searchParams.get('state')!, cookie };
  }
  async function callback(state: string, cookie: string) {
    return auth.callback(new Request(`${base}/auth/line/callback?code=CODE1&state=${state}`, { headers: { cookie } }));
  }
  return { auth, startLogin, callback };
}

const sessionCookieOf = (res: Response) =>
  res.headers.get('set-cookie')!.split(',').map((c) => c.trim()).find((c) => c.startsWith('tl_session='))!.split(';')[0];

test('a wrong state is refused (400)', async () => {
  const { startLogin, callback } = setup('U_admin');
  const { cookie } = await startLogin();
  expect((await callback('wrong', cookie)).status).toBe(400);
});

test('a LINE account that is not linked gets 403 and no session (Review Focus 2)', async () => {
  const { startLogin, callback } = setup('U_unlinked');
  const { state, cookie } = await startLogin();
  const res = await callback(state, cookie);
  expect(res.status).toBe(403);
  expect(res.headers.get('set-cookie') ?? '').not.toContain('tl_session=');
});

test('an admin gets a session cookie and goes to /admin; role staff goes to /admin/me', async () => {
  const a = setup('U_admin');
  const s = await a.startLogin();
  const res = await a.callback(s.state, s.cookie);
  expect(res.status).toBe(302);
  expect(res.headers.get('location')).toBe(`${base}/admin`);
  const cookie = res.headers.get('set-cookie')!;
  expect(cookie).toContain('tl_session=');
  expect(cookie).toContain('HttpOnly');
  expect(cookie).toContain('Secure');
  expect(cookie).toContain('SameSite=Lax');

  const w = setup('U_staffrole');
  const ws = await w.startLogin();
  expect((await w.callback(ws.state, ws.cookie)).headers.get('location')).toBe(`${base}/admin/me`);
});

test('a suspended staff member loses access on the next request (Review Focus 2)', async () => {
  const a = setup('U_admin');
  const s = await a.startLogin();
  const cookie = sessionCookieOf(await a.callback(s.state, s.cookie));
  const req = () => new Request(`${base}/admin`, { headers: { cookie } });
  expect((await getCurrentUser(pool, req(), secret, now))?.role).toBe('admin');
  await pool.query(`update staff set status = 'SUSPENDED' where line_user_id = 'U_admin'`);
  expect(await getCurrentUser(pool, req(), secret, now)).toBeNull();
});

test('requireUser refuses a missing session, a wrong role, and a cross-site POST', async () => {
  const adminId = (await pool.query(`select id from staff where line_user_id = 'U_admin'`)).rows[0].id;
  const workerId = (await pool.query(`select id from staff where line_user_id = 'U_staffrole'`)).rows[0].id;
  const opts = { db: pool, secret, baseUrl: base, now };
  const withSession = async (id: string, init: RequestInit = {}) =>
    new Request(`${base}/api/admin/rooms`, { ...init, headers: { ...(init.headers ?? {}), cookie: `tl_session=${await signSession(id, secret, now)}` } });

  expect(((await requireUser(new Request(`${base}/api/admin/rooms`), ['admin'], opts)) as Response).status).toBe(401);
  expect(((await requireUser(await withSession(workerId), ['admin'], opts)) as Response).status).toBe(403);
  const evil = await withSession(adminId, { method: 'POST', headers: { origin: 'https://evil.example' } });
  expect(((await requireUser(evil, ['admin'], opts)) as Response).status).toBe(403);
  const ok = await withSession(adminId, { method: 'POST', headers: { origin: base } });
  expect(((await requireUser(ok, ['admin'], opts)) as { role: string }).role).toBe('admin');
});

test('a page request with no session is redirected to LINE Login', async () => {
  const res = (await requireUser(new Request(`${base}/admin`), ['admin'], { db: pool, secret, baseUrl: base, now, page: true })) as Response;
  expect(res.status).toBe(302);
  expect(res.headers.get('location')).toBe(`${base}/auth/line/login`);
});

test('a link code binds the LINE account once; a reused link is refused (Review Focus 3)', async () => {
  const newHire = (await pool.query(`select id from staff where name = 'NewHire'`)).rows[0].id;
  const code = await createLinkCode(pool, newHire, now);

  const first = setup('U_newhire');
  const s1 = await first.startLogin(code);
  const ok = await first.callback(s1.state, s1.cookie);
  expect(ok.status).toBe(200);
  expect(await ok.text()).toContain('ผูกบัญชีเรียบร้อยแล้ว');
  expect((await pool.query('select line_user_id from staff where id = $1', [newHire])).rows[0].line_user_id).toBe('U_newhire');

  const again = setup('U_someone_else');
  const s2 = await again.startLogin(code);
  const used = await again.callback(s2.state, s2.cookie);
  expect(used.status).toBe(400);
  expect(await used.text()).toContain('ลิงก์นี้ถูกใช้แล้ว');
  expect((await pool.query('select line_user_id from staff where id = $1', [newHire])).rows[0].line_user_id).toBe('U_newhire');
});

test('logout clears the session cookie', async () => {
  const { auth } = setup('U_admin');
  const res = await auth.logout(new Request(`${base}/auth/logout`, { method: 'POST', headers: { origin: base } }));
  expect(res.headers.get('set-cookie')).toContain('tl_session=;');
  expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
});

test('the callback for a presenter link shows the presenter page and sets no session cookie', async () => {
  const p = (await pool.query(`insert into external_presenters (name) values ('Guest') returning id`)).rows[0].id;
  const code = await createPresenterLinkCode(pool, p, now);
  const flow = setup('U_guest_presenter');
  const s = await flow.startLogin(code);
  const res = await flow.callback(s.state, s.cookie);
  expect(res.status).toBe(200);
  expect(await res.text()).toContain('ผูกบัญชีวิทยากรเรียบร้อยแล้ว');
  expect(res.headers.get('set-cookie') ?? '').not.toMatch(/tl_session=[^;]/);
});
