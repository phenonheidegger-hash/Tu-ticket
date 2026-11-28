import type { Pool } from 'pg';
import { PgBoss } from 'pg-boss';
import { notifyAndSchedule, type LineDeps } from '../line/dispatcher.js';
import type { Notifier } from '../line/notifier.js';
import { sendReminder, REMINDER_JOB } from './reminder.js';
import { handleTimeout, type TimeoutOutcome } from './timeoutHandler.js';
import { TIMEOUT_JOB, type JobQueue } from './queue.js';

// Timer fired for an assignment. If the ticket passed to a substitute, that
// substitute's card goes out now.
export async function processTimeout(
  deps: LineDeps,
  job: { ticketId: string; assignmentId: string },
): Promise<TimeoutOutcome> {
  const now = deps.now ? deps.now() : new Date();
  const outcome = await handleTimeout(deps.db, job.assignmentId, now);
  if (outcome === 'REASSIGNED') {
    const next = await deps.db.query(
      `select id from assignments where ticket_id = $1 and status = 'SENT' order by created_at desc limit 1`,
      [job.ticketId],
    );
    if (next.rowCount) await notifyAndSchedule(deps, String(next.rows[0].id));
  }
  return outcome;
}

export async function processReminder(
  deps: { db: Pool; notifier: Notifier },
  job: { sessionId: string; staffId: string },
): Promise<void> {
  await sendReminder(deps.db, deps.notifier, job.sessionId, job.staffId);
}

// Every 5 minutes: each session starting in 25 to 30 minutes gets one reminder per
// on-shift staff member in its zone. singletonKey stops a second send while the
// first is still queued.
export async function sweepReminders(db: Pool, queue: JobQueue, now: Date): Promise<number> {
  const res = await db.query(
    `select x.id as session_id, sh.staff_id
       from sessions x
       join rooms r on r.id = x.room_id
       join shifts sh on sh.zone = r.zone
      where x.start_at >= $1::timestamptz + interval '25 minutes'
        and x.start_at <  $1::timestamptz + interval '30 minutes'
        and sh.start_at <= x.start_at and sh.end_at > x.start_at`,
    [now],
  );
  for (const row of res.rows) {
    await queue.send(
      REMINDER_JOB,
      { sessionId: String(row.session_id), staffId: String(row.staff_id) },
      { singletonKey: `reminder:${row.session_id}:${row.staff_id}` },
    );
  }
  return res.rowCount ?? 0;
}

// Starts the pg-boss queue: timeouts, reminders, and the reminder sweep.
export async function startWorker(cfg: { databaseUrl: string; db: Pool; notifier: Notifier }): Promise<PgBoss> {
  const boss = new PgBoss(cfg.databaseUrl);
  await boss.start();
  await boss.createQueue(TIMEOUT_JOB);
  await boss.createQueue(REMINDER_JOB);

  const queue: JobQueue = {
    send: (name, data, options) => boss.send(name, data as object, options),
  };
  const deps: LineDeps = { db: cfg.db, notifier: cfg.notifier, queue };

  await boss.work(TIMEOUT_JOB, async (jobs) => {
    for (const j of jobs) await processTimeout(deps, j.data as { ticketId: string; assignmentId: string });
  });
  await boss.work(REMINDER_JOB, async (jobs) => {
    for (const j of jobs) await processReminder(deps, j.data as { sessionId: string; staffId: string });
  });

  setInterval(() => {
    sweepReminders(cfg.db, queue, new Date()).catch((err) => console.error('reminder sweep failed', err));
  }, 5 * 60_000);
  return boss;
}
