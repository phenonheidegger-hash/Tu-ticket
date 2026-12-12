import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { CHECKLIST, sendMorningSummaries } from '../../src/jobs/morningSummary.js';
import type { Notifier, PushResult } from '../../src/line/notifier.js';

let pool: Pool;
let stop: () => Promise<void>;
let pushes: { to: string; text: string; retryKey?: string }[] = [];
let failNext = new Set<string>();
let failReason: 'OTHER' | 'QUOTA' | 'NOT_FRIEND' = 'OTHER';

const notifier: Notifier = {
  push: async (to, messages, opts): Promise<PushResult> => {
    if (failNext.has(to)) {
      failNext.delete(to);
      return { ok: false, reason: failReason };
    }
    pushes.push({ to, text: (messages[0] as { text: string }).text, retryKey: opts?.retryKey });
    return { ok: true };
  },
  reply: async (): Promise<PushResult> => ({ ok: true }),
};
const deps = () => ({ db: pool, notifier, baseUrl: 'https://app.example' });
// Bangkok wall-clock time on 1 Dec 2026 (UTC+7).
const at = (hhmm: string) => new Date(`2026-12-01T${hhmm}:00+07:00`);

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});

beforeEach(async () => {
  pushes = [];
  failNext = new Set();
  failReason = 'OTHER';
  await pool.query(
    'truncate daily_summaries_sent, events, assignments, tickets, sessions, shifts, staff, rooms restart identity cascade',
  );
  const r211 = (await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '211', 'LAW-2') returning id`)).rows[0].id;
  await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '305', 'LAW-3')`);
  const a = (await pool.query(`insert into staff (name, zones, line_user_id) values ('A', '{LAW-2}', 'UA') returning id`)).rows[0].id;
  const b = (await pool.query(`insert into staff (name, zones, line_user_id) values ('B', '{LAW-3}', 'UB') returning id`)).rows[0].id;
  await pool.query(
    `insert into shifts (staff_id, zone, start_at, end_at) values
       ($1, 'LAW-2', '2026-12-01T08:00:00+07:00', '2026-12-01T12:00:00+07:00'),
       ($2, 'LAW-3', '2026-12-01T08:00:00+07:00', '2026-12-01T12:00:00+07:00')`,
    [a, b],
  );
  // A class in LAW-2 during A's shift; nothing in LAW-3.
  await pool.query(
    `insert into sessions (room_id, start_at, end_at) values ($1, '2026-12-01T09:00:00+07:00', '2026-12-01T10:30:00+07:00')`,
    [r211],
  );
});

test('nothing is sent before 07:00 Bangkok time (Review Focus 5)', async () => {
  expect(await sendMorningSummaries(deps(), at('06:59'))).toBe(0);
  expect(pushes).toHaveLength(0);
});

test('from 07:00, a staff member with a shift and classes in their zone gets one summary', async () => {
  expect(await sendMorningSummaries(deps(), at('07:01'))).toBe(1);
  const a = pushes.filter((p) => p.to === 'UA');
  expect(a).toHaveLength(1);
  expect(a[0].text).toContain('09:00–10:30 LAW-211');
  expect(a[0].text).toContain(CHECKLIST);
  expect(a[0].text).toContain('https://app.example/admin/calendar');
  expect(a[0].retryKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
});

test('a staff member on shift with no classes in their zone gets nothing', async () => {
  await sendMorningSummaries(deps(), at('07:01'));
  expect(pushes.filter((p) => p.to === 'UB')).toHaveLength(0);
});

test('the summary is sent once per day', async () => {
  await sendMorningSummaries(deps(), at('07:01'));
  expect(await sendMorningSummaries(deps(), at('07:02'))).toBe(0);
  expect(pushes).toHaveLength(1);
});

test('a failed push is retried on the next tick (Review Focus 5)', async () => {
  failNext.add('UA');
  expect(await sendMorningSummaries(deps(), at('07:01'))).toBe(0);
  expect(await sendMorningSummaries(deps(), at('07:02'))).toBe(1);
  expect(pushes.filter((p) => p.to === 'UA')).toHaveLength(1);
});

test('a quota failure is not retried every minute for the rest of the day', async () => {
  failReason = 'QUOTA';
  failNext.add('UA');
  expect(await sendMorningSummaries(deps(), at('07:01'))).toBe(0);
  expect(await sendMorningSummaries(deps(), at('07:02'))).toBe(0);
  expect(pushes.filter((p) => p.to === 'UA')).toHaveLength(0);
});
