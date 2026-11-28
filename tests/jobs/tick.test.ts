import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { runTick } from '../../src/jobs/tick.js';
import type { Notifier, PushResult } from '../../src/line/notifier.js';

// Review Focus 1: Cloudflare may fire twice, or a tick may still be running when the
// next starts. Two ticks at once must act exactly like one.

let pool: Pool;
let stop: () => Promise<void>;
let pushes: { to: string }[] = [];
const notifier: Notifier = {
  push: async (to): Promise<PushResult> => {
    await new Promise((r) => setTimeout(r, 20)); // make the overlap real
    pushes.push({ to });
    return { ok: true };
  },
  reply: async (): Promise<PushResult> => ({ ok: true }),
};

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});
beforeEach(async () => {
  pushes = [];
  await pool.query(
    'truncate daily_summaries_sent, line_api_log, line_webhook_events, events, assignments, tickets, sessions, shifts, staff, rooms restart identity cascade',
  );
});

async function staffAndTicket(line: string) {
  const room = (await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', $1, 'LAW-2') returning id`, [line])).rows[0].id;
  const staff = (await pool.query(`insert into staff (name, zones, line_user_id) values ($1, '{LAW-2}', $1) returning id`, [line])).rows[0].id;
  const ticket = (
    await pool.query(
      `insert into tickets (room_id, reporter_type, reporter_line_id, category, status)
       values ($1, 'internal', 'U_r', 'AIR', 'NOTIFIED') returning id`,
      [room],
    )
  ).rows[0].id;
  return { staff, ticket };
}

test('two overlapping ticks push an unpushed card once and time out a lapsed one once', async () => {
  // Real clock: the push writes its PUSHED event with the database's now().
  const now = new Date();
  const u = await staffAndTicket('U1');
  await pool.query(`insert into assignments (ticket_id, staff_id, status, sent_at) values ($1, $2, 'SENT', $3)`, [
    u.ticket,
    u.staff,
    new Date(now.getTime() - 3 * 60_000),
  ]);
  const l = await staffAndTicket('U2');
  const lapsed = (
    await pool.query(`insert into assignments (ticket_id, staff_id, status, sent_at) values ($1, $2, 'SENT', $3) returning id`, [
      l.ticket,
      l.staff,
      new Date(now.getTime() - 10 * 60_000),
    ])
  ).rows[0].id;
  await pool.query(`insert into events (ticket_id, assignment_id, actor, action, at) values ($1, $2, 'system', 'PUSHED', $3)`, [
    l.ticket,
    lapsed,
    new Date(now.getTime() - 9 * 60_000),
  ]);

  const deps = { db: pool, notifier, now: () => now };
  await Promise.all([runTick(deps, now), runTick(deps, now)]);

  expect(pushes.filter((p) => p.to === 'U1')).toHaveLength(1);
  const timedOut = (await pool.query(`select count(*)::int as n from events where action = 'TIMED_OUT'`)).rows[0].n;
  expect(timedOut).toBe(1);
});

test('two overlapping ticks send each morning summary once', async () => {
  const room = (await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '211', 'LAW-2') returning id`)).rows[0].id;
  const a = (await pool.query(`insert into staff (name, zones, line_user_id) values ('A', '{LAW-2}', 'UA') returning id`)).rows[0].id;
  await pool.query(
    `insert into shifts (staff_id, zone, start_at, end_at) values ($1, 'LAW-2', '2026-12-01T08:00:00+07:00', '2026-12-01T12:00:00+07:00')`,
    [a],
  );
  await pool.query(
    `insert into sessions (room_id, start_at, end_at) values ($1, '2026-12-01T09:00:00+07:00', '2026-12-01T10:00:00+07:00')`,
    [room],
  );
  const now = new Date('2026-12-01T07:01:00+07:00');
  const deps = { db: pool, notifier, now: () => now, baseUrl: 'https://app.example' };
  const [r1, r2] = await Promise.all([runTick(deps, now), runTick(deps, now)]);
  expect(r1.summaries + r2.summaries).toBe(1);
  expect(pushes.filter((p) => p.to === 'UA')).toHaveLength(1);
});

test('the tick removes LINE logs and webhook ids older than 90 days', async () => {
  const now = new Date('2026-12-01T07:01:00+07:00');
  await pool.query(`insert into line_api_log (at, direction, method, endpoint, status) values
     ($1, 'out', 'POST', '/v2/bot/message/push', 200), ($2, 'out', 'POST', '/v2/bot/message/push', 200)`, [
    new Date(now.getTime() - 91 * 86400_000),
    new Date(now.getTime() - 1 * 86400_000),
  ]);
  await pool.query(`insert into line_webhook_events (webhook_event_id, received_at) values ('old', $1), ('new', $2)`, [
    new Date(now.getTime() - 91 * 86400_000),
    new Date(now.getTime() - 1 * 86400_000),
  ]);
  await runTick({ db: pool, notifier, now: () => now }, now);
  expect((await pool.query('select count(*)::int as n from line_api_log')).rows[0].n).toBe(1);
  expect((await pool.query(`select webhook_event_id from line_webhook_events`)).rows.map((r) => r.webhook_event_id)).toEqual(['new']);
});

test('symptom notes older than 90 days are deleted; newer ones and the ticket stay', async () => {
  const now = new Date('2026-12-01T07:01:00+07:00');
  const room = (await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '990', 'LAW-9') returning id`)).rows[0].id;
  const t = (
    await pool.query(
      `insert into tickets (room_id, reporter_type, reporter_line_id, category, status) values ($1, 'internal', 'U1', 'internet', 'CLOSED') returning id`,
      [room],
    )
  ).rows[0].id;
  await pool.query(
    `insert into ticket_notes (ticket_id, reporter_line_id, text, created_at) values ($1, 'U1', 'old', $2), ($1, 'U1', 'new', $3)`,
    [t, new Date(now.getTime() - 91 * 86400_000), new Date(now.getTime() - 1 * 86400_000)],
  );
  await runTick({ db: pool, notifier, now: () => now }, now);
  expect((await pool.query('select text from ticket_notes')).rows.map((r) => r.text)).toEqual(['new']);
  expect((await pool.query('select count(*)::int as n from tickets')).rows[0].n).toBe(1);
});
