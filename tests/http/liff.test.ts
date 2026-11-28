import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { createLiffHandlers } from '../../src/http/liff.js';
import type { Notifier, PushResult } from '../../src/line/notifier.js';

const base = 'https://app.example';
// 10:00 Bangkok on 1 Dec 2026.
const now = new Date('2026-12-01T03:00:00Z');
let pool: Pool;
let stop: () => Promise<void>;
let pushes: string[] = [];
let ids: Record<string, string> = {};
let deferred: Promise<unknown> = Promise.resolve();

const notifier: Notifier = {
  push: async (to): Promise<PushResult> => {
    pushes.push(to);
    return { ok: true };
  },
  reply: async (): Promise<PushResult> => ({ ok: true }),
};

// Stands in for LINE's verify endpoint.
const SUBS: Record<string, string | null> = {
  'tok-student': 'U_student',
  'tok-other': 'U_other',
  'tok-guest': 'U_guest',
  'tok-pending': 'U_pending',
  'tok-susp': 'U_susp',
  'tok-nosub': null,
};
const verifyCalls: string[] = [];
const fakeFetch = (async (_url: string, init: RequestInit) => {
  const form = new URLSearchParams(String(init.body));
  verifyCalls.push(form.get('client_id') ?? '');
  const token = form.get('id_token') ?? '';
  if (!(token in SUBS)) return new Response('{"error":"invalid_request"}', { status: 400 });
  return new Response(JSON.stringify(SUBS[token] ? { sub: SUBS[token] } : {}), { status: 200 });
}) as unknown as typeof fetch;

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});
beforeEach(async () => {
  await deferred; // a card push left running by the previous test
  pushes = [];
  await pool.query(
    'truncate ticket_notes, events, assignments, tickets, sessions, external_presenters, shifts, staff, rooms restart identity cascade',
  );
  const room = async (no: string) =>
    (await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', $1, 'LAW-2') returning id`, [no])).rows[0].id as string;
  ids = { r205: await room('205'), r206: await room('206'), r207: await room('207') };
  const a = (await pool.query(`insert into staff (name, zones, line_user_id) values ('A', '{LAW-2}', 'UA') returning id`)).rows[0].id;
  await pool.query(
    `insert into shifts (staff_id, zone, start_at, end_at) values ($1, 'LAW-2', '2026-12-01T01:00:00Z', '2026-12-01T09:00:00Z')`,
    [a],
  );
  const guest = (
    await pool.query(`insert into external_presenters (name, line_user_id, status) values ('Guest', 'U_guest', 'APPROVED') returning id`)
  ).rows[0].id;
  await pool.query(`insert into external_presenters (name, line_user_id, status) values ('P', 'U_pending', 'PENDING'), ('S', 'U_susp', 'SUSPENDED')`);
  // Guest teaches in 206 at 09:00 and 207 at 13:00 today, and in 205 tomorrow.
  await pool.query(
    `insert into sessions (room_id, start_at, end_at, external_presenter_id) values
       ($1, '2026-12-01T02:00:00Z', '2026-12-01T04:00:00Z', $4),
       ($2, '2026-12-01T06:00:00Z', '2026-12-01T08:00:00Z', $4),
       ($3, '2026-12-02T02:00:00Z', '2026-12-02T04:00:00Z', $4)`,
    [ids.r206, ids.r207, ids.r205, guest],
  );
});

const h = () =>
  createLiffHandlers({
    getDeps: () => ({ db: pool, notifier, now: () => now }),
    channelId: 'LOGIN_CH',
    baseUrl: base,
    fetchFn: fakeFetch,
    defer: (p) => void (deferred = p),
  });
const ctxReq = (token?: string) =>
  new Request(`${base}/api/liff/context`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
const reportReq = (token: string | undefined, body: object, origin: string | null = base) => {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  if (origin) headers.origin = origin;
  return new Request(`${base}/api/liff/report`, { method: 'POST', headers, body: JSON.stringify(body) });
};
const good = () => ({ roomId: ids.r205, category: 'internet', description: 'เน็ตหลุดทั้งห้อง', urgent: false });
const count = async (t: string) => (await pool.query(`select count(*)::int as n from ${t}`)).rows[0].n;

test('no token, a token LINE rejects, or a token with no sub answers 401 and creates nothing (Review Focus 2)', async () => {
  for (const tok of [undefined, 'forged', 'tok-nosub']) {
    expect((await h().context(ctxReq(tok))).status).toBe(401);
    expect((await h().report(reportReq(tok, good()))).status).toBe(401);
  }
  expect(await count('tickets')).toBe(0);
  expect(verifyCalls.every((c) => c === 'LOGIN_CH')).toBe(true);
});

test('context lists all rooms for an internal reporter, with the active categories', async () => {
  const res = await h().context(ctxReq('tok-student'));
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.mode).toBe('internal');
  expect(body.rooms.map((r: { code: string }) => r.code)).toEqual(['LAW-205', 'LAW-206', 'LAW-207']);
  expect(body.suggestedRoomId).toBeNull();
  expect(body.categories.map((c: { code: string }) => c.code)).toEqual(['computer', 'facility', 'internet', 'other']);
});

test("context lists only today's rooms for an approved presenter, suggesting the nearest class", async () => {
  const body = await (await h().context(ctxReq('tok-guest'))).json();
  expect(body.mode).toBe('presenter');
  expect(body.rooms.map((r: { code: string }) => r.code)).toEqual(['LAW-206', 'LAW-207']);
  expect(body.suggestedRoomId).toBe(ids.r206);
});

test('context tells a pending or suspended presenter why', async () => {
  const pending = await (await h().context(ctxReq('tok-pending'))).json();
  expect(pending).toMatchObject({ mode: 'blocked' });
  expect(pending.message).toContain('รอการอนุมัติ');
  const susp = await (await h().context(ctxReq('tok-susp'))).json();
  expect(susp).toEqual({ mode: 'blocked', message: 'บัญชีวิทยากรของคุณถูกระงับ กรุณาติดต่อเจ้าหน้าที่' });
});

test('report creates a ticket with its note and pushes a card', async () => {
  const res = await h().report(reportReq('tok-student', { ...good(), urgent: true }));
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.kind).toBe('TICKET');
  expect(body.message).toContain('รับเรื่องแล้ว ห้อง LAW-205');
  await deferred;
  expect(pushes).toEqual(['UA']);
  const t = (await pool.query('select category, urgency, reporter_line_id from tickets')).rows[0];
  expect(t).toEqual({ category: 'internet', urgency: 'urgent', reporter_line_id: 'U_student' });
  expect((await pool.query('select text, line_message_id from ticket_notes')).rows[0]).toEqual({
    text: 'เน็ตหลุดทั้งห้อง',
    line_message_id: null,
  });
});

test('report from a presenter for another room or another day is rejected with the chat message (Review Focus 3)', async () => {
  const res = await h().report(reportReq('tok-guest', good())); // 205 is tomorrow
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.kind).toBe('REJECTED');
  expect(body.message).toBe('คุณสามารถแจ้งได้เฉพาะห้องและคาบที่คุณเป็นวิทยากรเท่านั้น');
  expect(await count('tickets')).toBe(0);
  expect((await (await h().report(reportReq('tok-guest', { ...good(), roomId: ids.r206 }))).json()).kind).toBe('TICKET');
});

test('report validates room, category and symptom length', async () => {
  const bad = async (over: object) => (await h().report(reportReq('tok-student', { ...good(), ...over }))).status;
  expect(await bad({ roomId: 'not-a-uuid' })).toBe(400);
  expect(await bad({ roomId: '00000000-0000-4000-8000-000000000000' })).toBe(400);
  expect(await bad({ category: 'MIC' })).toBe(400);
  expect(await bad({ description: '   ' })).toBe(400);
  expect(await bad({ description: 'ก'.repeat(501) })).toBe(400);
  expect(await bad({ description: 'ก'.repeat(500) })).toBe(200);
});

test('report refuses a request from another origin', async () => {
  expect((await h().report(reportReq('tok-student', good(), 'https://evil.example'))).status).toBe(403);
  expect((await h().report(reportReq('tok-student', good(), null))).status).toBe(403);
  expect(await count('tickets')).toBe(0);
});

test('a duplicate through the form answers มีผู้แจ้งเรื่องนี้แล้ว', async () => {
  await h().report(reportReq('tok-student', good()));
  await deferred;
  const body = await (await h().report(reportReq('tok-other', { ...good(), description: 'wifi ไม่ขึ้น' }))).json();
  expect(body).toMatchObject({ kind: 'DUPLICATE', message: 'มีผู้แจ้งเรื่องนี้แล้ว เจ้าหน้าที่กำลังดำเนินการ' });
  expect(await count('tickets')).toBe(1);
  expect(await count('ticket_notes')).toBe(2);
});

test('a presenter with no class today is told so instead of getting an empty form', async () => {
  await pool.query(`update sessions set start_at = start_at + interval '3 days', end_at = end_at + interval '3 days'`);
  const body = await (await h().context(ctxReq('tok-guest'))).json();
  expect(body).toEqual({ mode: 'blocked', message: 'แจ้งได้เฉพาะในวันที่มีคาบสอนของคุณ' });
});
