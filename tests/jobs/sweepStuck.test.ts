import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { sweepStuck } from '../../src/jobs/worker.js';
import type { Notifier, PushResult } from '../../src/line/notifier.js';
import type { JobQueue } from '../../src/jobs/queue.js';

// Review fix 6: a crash between dispatch and push, or a failed timer, must not leave
// a ticket stuck. The sweeper re-pushes unpushed assignments and times out lapsed ones.

let pool: Pool;
let stop: () => Promise<void>;
const now = new Date('2026-12-01T03:00:00Z');
let pushed: { to: string }[] = [];
const notifier: Notifier = {
  push: async (to): Promise<PushResult> => {
    pushed.push({ to });
    return { ok: true };
  },
};
const jobs: { name: string }[] = [];
const queue: JobQueue = {
  send: async (name) => {
    jobs.push({ name });
    return 'job';
  },
};

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});

beforeEach(async () => {
  pushed = [];
  jobs.length = 0;
  await pool.query(
    'truncate events, phone_views, room_visits, assignments, tickets, shifts, staff, rooms restart identity cascade',
  );
});

async function fixture() {
  const room = (await pool.query(`insert into rooms (building, room_no, zone) values ('LAW', '210', 'LAW-2') returning id`))
    .rows[0].id;
  const staff = (
    await pool.query(`insert into staff (name, zones, line_user_id) values ('A', '{LAW-2}', 'UA') returning id`)
  ).rows[0].id;
  await pool.query(
    `insert into shifts (staff_id, zone, start_at, end_at) values ($1, 'LAW-2', '2026-12-01T01:00:00Z', '2026-12-01T05:00:00Z')`,
    [staff],
  );
  const ticket = (
    await pool.query(
      `insert into tickets (room_id, reporter_type, reporter_line_id, category, status)
       values ($1, 'internal', 'U_r', 'AIR', 'NOTIFIED') returning id`,
      [room],
    )
  ).rows[0].id;
  return { staff, ticket };
}

test('an assignment that was never pushed is pushed by the sweep', async () => {
  // Uses the real clock: the push writes its PUSHED event with the database's now(),
  // and the sweep must see that event as fresh.
  const clock = new Date();
  const { staff, ticket } = await fixture();
  const asg = (
    await pool.query(
      `insert into assignments (ticket_id, staff_id, status, sent_at)
       values ($1, $2, 'SENT', $3) returning id`,
      [ticket, staff, new Date(clock.getTime() - 3 * 60_000)],
    )
  ).rows[0].id;

  const n = await sweepStuck({ db: pool, notifier, queue, now: () => clock }, clock);

  expect(n).toBe(1);
  expect(pushed.map((p) => p.to)).toEqual(['UA']);
  const pushedEvent = await pool.query(
    `select 1 from events where assignment_id = $1 and action = 'PUSHED'`,
    [asg],
  );
  expect(pushedEvent.rowCount).toBe(1);
});

test('a pushed assignment whose window lapsed without a timer is timed out by the sweep', async () => {
  const { staff, ticket } = await fixture();
  const asg = (
    await pool.query(
      `insert into assignments (ticket_id, staff_id, status, sent_at)
       values ($1, $2, 'SENT', $3) returning id`,
      [ticket, staff, new Date(now.getTime() - 10 * 60_000)],
    )
  ).rows[0].id;
  await pool.query(
    `insert into events (ticket_id, assignment_id, actor, action, at) values ($1, $2, 'system', 'PUSHED', $3)`,
    [ticket, asg, new Date(now.getTime() - 9 * 60_000)],
  );

  await sweepStuck({ db: pool, notifier, queue, now: () => now }, now);

  const status = (await pool.query('select status from assignments where id = $1', [asg])).rows[0].status;
  expect(status).toBe('TIMED_OUT');
  const t = (await pool.query('select status from tickets where id = $1', [ticket])).rows[0].status;
  expect(t).toBe('ESCALATED');
});
