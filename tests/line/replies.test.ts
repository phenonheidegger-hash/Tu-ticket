import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { createLineHandler, pushAssignment } from '../../src/line/dispatcher.js';
import type { Notifier, PushResult } from '../../src/line/notifier.js';

// Task 2: replies (free) for anything answering the user's own action; push only for
// cards and notices; and the LINE platform rules from spec section 17.

let pool: Pool;
let stop: () => Promise<void>;
const t0 = new Date('2026-12-01T02:00:00Z');

let pushes: { to: string; messages: any[]; retryKey?: string }[] = [];
let replies: { token: string; messages: any[] }[] = [];
const notifier: Notifier = {
  push: async (to, messages, opts): Promise<PushResult> => {
    pushes.push({ to, messages: messages as any[], retryKey: opts?.retryKey });
    return { ok: true };
  },
  reply: async (token, messages): Promise<PushResult> => {
    replies.push({ token, messages: messages as any[] });
    return { ok: true };
  },
};

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});
beforeEach(async () => {
  pushes = [];
  replies = [];
  await pool.query(
    'truncate events, phone_views, room_visits, assignments, tickets, shifts, staff, rooms, sessions, external_presenters, import_batches, programs restart identity cascade',
  );
  await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '205', 'LAW-2')`);
  const a = (await pool.query(`insert into staff (name, zones, line_user_id) values ('A', '{LAW-2}', 'UA') returning id`)).rows[0].id;
  const b = (await pool.query(`insert into staff (name, zones, line_user_id) values ('B', '{LAW-2}', 'UB') returning id`)).rows[0].id;
  await pool.query(
    `insert into shifts (staff_id, zone, start_at, end_at) values
       ($1, 'LAW-2', '2026-12-01T01:00:00Z', '2026-12-01T05:00:00Z'),
       ($2, 'LAW-2', '2026-12-01T01:00:00Z', '2026-12-01T05:00:00Z')`,
    [a, b],
  );
});

const handler = () => createLineHandler({ db: pool, notifier, now: () => t0 });
const text = (userId: string | undefined, body: string, replyToken: string, id = `M_${replyToken}`) => ({
  type: 'message', replyToken, source: { type: 'user', userId }, message: { type: 'text', id, text: body },
});
const post = (userId: string, data: string, replyToken: string) => ({
  type: 'postback', replyToken, source: { type: 'user', userId }, postback: { data },
});

test('accepting answers with one reply that carries the progress card, and no push to the staff member', async () => {
  const handle = handler();
  await handle(text('U_student', 'แจ้ง LAW-205 MIC', 'RT0'));
  const aid = (await pool.query(`select id from assignments where status = 'SENT'`)).rows[0].id;
  const pushesBefore = pushes.length;

  await handle(post('UA', `action=ACCEPT&aid=${aid}`, 'RT1'));

  const r = replies.filter((x) => x.token === 'RT1');
  expect(r).toHaveLength(1);
  expect(JSON.stringify(r[0].messages)).toContain(`action=DONE&aid=${aid}`);
  expect(pushes.length).toBe(pushesBefore);
});

test('the reporter gets a reply, both for a bad format and for an accepted report', async () => {
  const handle = handler();
  await handle(text('U_student', 'สวัสดี', 'RT2'));
  expect(replies.map((x) => x.token)).toContain('RT2');
  await handle(text('U_student', 'แจ้ง LAW-205 MIC', 'RT3'));
  const r = replies.find((x) => x.token === 'RT3');
  expect(JSON.stringify(r!.messages)).toContain('รับเรื่องแล้ว');
});

test('a staff member who blocked the OA is not pushed and the ticket moves on (LINE rule)', async () => {
  await pool.query(`update staff set line_blocked_at = now() where name = 'A'`);
  const handle = handler();
  await handle(text('U_student', 'แจ้ง LAW-205 MIC', 'RT4'));
  expect(pushes.map((p) => p.to)).toEqual(['UB']); // A is never selected, so no call goes to UA
});

test('unfollow marks the staff member blocked and follow clears it', async () => {
  const handle = handler();
  await handle({ type: 'unfollow', source: { type: 'user', userId: 'UA' } });
  expect((await pool.query(`select line_blocked_at from staff where name = 'A'`)).rows[0].line_blocked_at).not.toBeNull();
  await handle({ type: 'follow', replyToken: 'RT5', source: { type: 'user', userId: 'UA' } });
  expect((await pool.query(`select line_blocked_at from staff where name = 'A'`)).rows[0].line_blocked_at).toBeNull();
});

test('an event without a user ID gets one reply asking for consent and creates nothing', async () => {
  const handle = handler();
  await handle(text(undefined, 'แจ้ง LAW-205 MIC', 'RT6'));
  expect(replies.filter((x) => x.token === 'RT6')).toHaveLength(1);
  expect((await pool.query('select count(*)::int as n from tickets')).rows[0].n).toBe(0);
});

test('pushing the same card twice reuses its retry key, so LINE delivers it once', async () => {
  const handle = handler();
  await handle(text('U_student', 'แจ้ง LAW-205 MIC', 'RT7'));
  const aid = (await pool.query(`select id from assignments where status = 'SENT'`)).rows[0].id;
  await pushAssignment({ db: pool, notifier, now: () => t0 }, aid); // e.g. the sweep re-pushes after a lost response
  const keys = pushes.filter((p) => p.to === 'UA').map((p) => p.retryKey);
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
});

test('an assigned staff member with no LINE account fails the push without calling LINE', async () => {
  // Assign directly, as a supervisor override could, to someone who never linked LINE.
  const t = (await pool.query(`insert into tickets (room_id, reporter_type, reporter_line_id, category, status)
     select id, 'internal', 'U_r', 'AIR', 'NOTIFIED' from rooms limit 1 returning id`)).rows[0].id;
  const c = (await pool.query(`insert into staff (name, zones) values ('C', '{LAW-2}') returning id`)).rows[0].id;
  const asg = (await pool.query(`insert into assignments (ticket_id, staff_id, status, sent_at) values ($1, $2, 'SENT', $3) returning id`, [t, c, t0])).rows[0].id;

  await pushAssignment({ db: pool, notifier, now: () => t0 }, asg);

  const row = (await pool.query('select status, decline_reason from assignments where id = $1', [asg])).rows[0];
  expect(row.status).toBe('DECLINED');
  expect(row.decline_reason).toBe('PUSH_FAILED_NOT_FRIEND');
  expect(pushes.some((p) => p.to === null || p.to === undefined)).toBe(false);
});

test('the chat command stores the category and symptom and pushes the card', async () => {
  await handler()(text('U_student', 'แจ้ง LAW-205 internet เน็ตหลุดทั้งห้อง', 'RT10'));
  expect((await pool.query('select category from tickets')).rows[0].category).toBe('internet');
  expect((await pool.query('select text from ticket_notes')).rows[0].text).toBe('เน็ตหลุดทั้งห้อง');
  expect(pushes).toHaveLength(1);
});

test('a duplicate in chat replies มีผู้แจ้งเรื่องนี้แล้ว and pushes nothing', async () => {
  await handler()(text('U_student', 'แจ้ง LAW-205 internet เน็ตหลุด', 'RT11'));
  const before = pushes.length;
  await handler()(text('U_other', 'แจ้ง LAW-205 internet wifi ไม่ขึ้น', 'RT12'));
  expect(JSON.stringify(replies.find((x) => x.token === 'RT12')!.messages)).toContain('มีผู้แจ้งเรื่องนี้แล้ว');
  expect(pushes.length).toBe(before);
});

test('unsend removes only that note (Review Focus 4)', async () => {
  await handler()(text('U_student', 'แจ้ง LAW-205 internet เน็ตหลุด', 'RT13', 'M_a'));
  await handler()(text('U_other', 'แจ้ง LAW-205 internet โทร 0812345678', 'RT14', 'M_b'));
  await handler()({ type: 'unsend', source: { type: 'user', userId: 'U_other' }, unsend: { messageId: 'M_b' } });
  expect((await pool.query('select text from ticket_notes')).rows.map((r) => r.text)).toEqual(['เน็ตหลุด']);
  expect((await pool.query('select count(*)::int as n from tickets')).rows[0].n).toBe(1);
});
