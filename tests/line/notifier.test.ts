import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { dispatchNext } from '../../src/assign/engine.js';
import { notifyAssignment, type Notifier, type PushResult } from '../../src/line/notifier.js';
import { notifyEscalation } from '../../src/line/dispatcher.js';

let pool: Pool;
let stop: () => Promise<void>;

const t0 = new Date('2026-12-01T02:00:00Z');
let roomId: string;
let staffA: string;
let staffB: string;

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});

beforeEach(async () => {
  await pool.query(
    'truncate events, phone_views, room_visits, assignments, tickets, shifts, staff, rooms restart identity cascade',
  );
  roomId = (
    await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '205', 'LAW-2') returning id`)
  ).rows[0].id;
  const mk = async (name: string, line: string) =>
    (
      await pool.query(
        `insert into staff (name, zones, line_user_id) values ($1, '{LAW-2}', $2) returning id`,
        [name, line],
      )
    ).rows[0].id as string;
  staffA = await mk('A', 'UA');
  staffB = await mk('B', 'UB');
  await pool.query(
    `insert into shifts (staff_id, zone, start_at, end_at) values
       ($1, 'LAW-2', '2026-12-01T01:00:00Z', '2026-12-01T05:00:00Z'),
       ($2, 'LAW-2', '2026-12-01T01:00:00Z', '2026-12-01T05:00:00Z')`,
    [staffA, staffB],
  );
});

async function freshTicket(): Promise<{ ticketId: string; a1Id: string }> {
  const t = await pool.query(
    `insert into tickets (room_id, reporter_type, reporter_line_id, category)
     values ($1, 'internal', 'U_r', 'MIC') returning id`,
    [roomId],
  );
  const ticketId = t.rows[0].id as string;
  const a1 = (await dispatchNext(pool, ticketId, t0))!;
  return { ticketId, a1Id: a1.id };
}

function fakeNotifier(result: PushResult): Notifier & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    push: async (lineUserId) => {
      calls.push(lineUserId);
      return result;
    },
    reply: async () => ({ ok: true }),
  };
}

test('a successful push leaves the assignment SENT and logs it', async () => {
  const { ticketId, a1Id } = await freshTicket();
  const notifier = fakeNotifier({ ok: true });

  const outcome = await notifyAssignment({ db: pool, notifier }, a1Id, t0);

  expect(outcome).toBe('SENT');
  expect(notifier.calls).toEqual(['UA']);
  const asg = (await pool.query('select status from assignments where id = $1', [a1Id])).rows[0];
  expect(asg.status).toBe('SENT');
  const ev = await pool.query(`select action from events where ticket_id = $1 and action = 'PUSHED'`, [ticketId]);
  expect(ev.rowCount).toBe(1);
});

test('a failed push (not a friend) passes the ticket on immediately (Review Focus 3)', async () => {
  const { ticketId, a1Id } = await freshTicket();
  const notifier = fakeNotifier({ ok: false, reason: 'NOT_FRIEND' });

  const outcome = await notifyAssignment({ db: pool, notifier }, a1Id, t0);

  expect(outcome).toBe('REASSIGNED');
  const failed = (await pool.query('select status, decline_reason from assignments where id = $1', [a1Id])).rows[0];
  expect(failed.status).toBe('DECLINED');
  expect(failed.decline_reason).toBe('PUSH_FAILED_NOT_FRIEND');
  const next = (
    await pool.query(`select staff_id, parent_assignment_id from assignments where ticket_id = $1 and id <> $2`, [
      ticketId,
      a1Id,
    ])
  ).rows[0];
  expect(next.staff_id).toBe(staffB);
  expect(next.parent_assignment_id).toBe(a1Id);
});

test('a failed push with nobody left escalates the ticket', async () => {
  const { ticketId, a1Id } = await freshTicket();
  // Only one candidate exists for this ticket's room in the next attempt.
  await pool.query(`delete from shifts where staff_id = $1`, [staffB]);

  const outcome = await notifyAssignment({ db: pool, notifier: fakeNotifier({ ok: false, reason: 'QUOTA' }) }, a1Id, t0);

  expect(outcome).toBe('ESCALATED');
  const t = (await pool.query('select status from tickets where id = $1', [ticketId])).rows[0];
  expect(t.status).toBe('ESCALATED');
});

test('the pushed card carries the category label, the first symptom and the bring list', async () => {
  await pool.query(`update categories set bring = '{สาย HDMI}' where code = 'computer'`);
  try {
    const t = await pool.query(
      `insert into tickets (room_id, reporter_type, reporter_line_id, category) values ($1, 'internal', 'U_r', 'computer') returning id`,
      [roomId],
    );
    const ticketId = t.rows[0].id as string;
    await pool.query(
      `insert into ticket_notes (ticket_id, reporter_line_id, text, created_at) values ($1, 'U_r', 'จอไม่ติด', $2), ($1, 'U_x', 'ไม่มีภาพ', $3)`,
      [ticketId, new Date('2026-12-01T01:59:00Z'), new Date('2026-12-01T01:59:30Z')],
    );
    const a1 = (await dispatchNext(pool, ticketId, t0))!;
    const sent: unknown[] = [];
    const n: Notifier = { push: async (_to, m) => (sent.push(m), { ok: true }), reply: async () => ({ ok: true }) };
    await notifyAssignment({ db: pool, notifier: n }, a1.id, t0);
    const body = JSON.stringify(sent);
    expect(body).toContain('หมวด: คอมพิวเตอร์');
    expect(body).toContain('อาการ: จอไม่ติด (+ อีก 1 รายการ)');
    expect(body).toContain('• สาย HDMI');
  } finally {
    await pool.query(`update categories set bring = '{}' where code = 'computer'`);
  }
});

test('escalation text includes the category label and the first symptom', async () => {
  await pool.query(`insert into staff (name, role, line_user_id) values ('C', 'coordinator', 'UC')`);
  const t = await pool.query(
    `insert into tickets (room_id, reporter_type, reporter_line_id, category, urgency) values ($1, 'internal', 'U_r', 'internet', 'urgent') returning id`,
    [roomId],
  );
  await pool.query(`insert into ticket_notes (ticket_id, reporter_line_id, text) values ($1, 'U_r', $2)`, [t.rows[0].id, 'ก'.repeat(100)]);
  const sent: unknown[] = [];
  const n: Notifier = { push: async (_to, m) => (sent.push(m), { ok: true }), reply: async () => ({ ok: true }) };
  expect(await notifyEscalation({ db: pool, notifier: n }, String(t.rows[0].id))).toBe(1);
  const body = JSON.stringify(sent);
  expect(body).toContain('(internet, ด่วน)');
  expect(body).toContain(`อาการ: ${'ก'.repeat(80)}…`);
  expect(body).not.toContain('ก'.repeat(81));
});
