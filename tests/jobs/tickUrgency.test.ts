import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';

// Both timeouts default to 5 minutes, so the difference cannot be seen without
// changing one. Mock the settings so urgent tickets time out after 2 minutes.
vi.mock('../../src/settings.js', () => ({
  timeoutMinutes: (u: 'normal' | 'urgent') => (u === 'urgent' ? 2 : 5),
}));

const { sweepStuck } = await import('../../src/jobs/worker.js');

let pool: Pool;
let stop: () => Promise<void>;
const now = new Date('2026-12-01T03:00:00Z');
const notifier = { push: async () => ({ ok: true as const }), reply: async () => ({ ok: true as const }) };

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});
beforeEach(async () => {
  await pool.query('truncate events, assignments, tickets, staff, rooms restart identity cascade');
});

async function pushedAssignment(urgency: 'normal' | 'urgent', line: string): Promise<string> {
  const room = (await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', $1, 'LAW-2') returning id`, [line])).rows[0].id;
  const staff = (await pool.query(`insert into staff (name, zones, line_user_id) values ($1, '{LAW-2}', $1) returning id`, [line])).rows[0].id;
  const ticket = (
    await pool.query(
      `insert into tickets (room_id, reporter_type, reporter_line_id, category, urgency, status)
       values ($1, 'internal', 'U_r', 'AIR', $2, 'NOTIFIED') returning id`,
      [room, urgency],
    )
  ).rows[0].id;
  const asg = (
    await pool.query(`insert into assignments (ticket_id, staff_id, status, sent_at) values ($1, $2, 'SENT', $3) returning id`, [
      ticket,
      staff,
      new Date(now.getTime() - 4 * 60_000),
    ])
  ).rows[0].id;
  await pool.query(`insert into events (ticket_id, assignment_id, actor, action, at) values ($1, $2, 'system', 'PUSHED', $3)`, [
    ticket,
    asg,
    new Date(now.getTime() - 3 * 60_000),
  ]);
  return asg;
}

test('the timeout follows the ticket urgency: an urgent ticket times out after its own (shorter) window', async () => {
  const urgent = await pushedAssignment('urgent', 'UU');
  const normal = await pushedAssignment('normal', 'UN');

  await sweepStuck({ db: pool, notifier, now: () => now }, now);

  const status = async (id: string) => (await pool.query('select status from assignments where id = $1', [id])).rows[0].status;
  expect(await status(urgent)).toBe('TIMED_OUT'); // pushed 3 min ago, window 2 min
  expect(await status(normal)).toBe('SENT'); // pushed 3 min ago, window 5 min
});
