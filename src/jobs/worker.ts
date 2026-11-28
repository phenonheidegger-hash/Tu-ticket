import { pushAssignment, notifyEscalation, type LineDeps } from '../line/dispatcher.js';
import { timeoutMinutes } from '../settings.js';
import { handleTimeout, type TimeoutOutcome } from './timeoutHandler.js';

// Pushes an unpushed card unless another tick is already doing it. A transaction-
// scoped advisory lock keyed on the assignment is held while the push runs; a
// second tick that cannot take it skips the card. The push itself uses other pool
// connections, which the advisory lock does not block.
async function pushIfStillUnpushed(deps: LineDeps, assignmentId: string): Promise<boolean> {
  const c = await deps.db.connect();
  try {
    await c.query('begin');
    const got = (await c.query(`select pg_try_advisory_xact_lock(hashtextextended($1, 0)) as ok`, [assignmentId]))
      .rows[0].ok;
    if (!got) {
      await c.query('rollback');
      return false;
    }
    const stillDue = await c.query(
      `select 1 from assignments a
        where a.id = $1 and a.status = 'SENT'
          and not exists (select 1 from events e where e.assignment_id = a.id and e.action = 'PUSHED')`,
      [assignmentId],
    );
    if (stillDue.rowCount) await pushAssignment(deps, assignmentId);
    await c.query('commit');
    return Boolean(stillDue.rowCount);
  } catch (err) {
    await c.query('rollback').catch(() => {});
    throw err;
  } finally {
    c.release();
  }
}

// A response window closed for an assignment. If the ticket passed to a substitute,
// that substitute's card goes out now; if nobody is left, the coordinators are told.
export async function processTimeout(
  deps: LineDeps,
  job: { ticketId: string; assignmentId: string },
): Promise<TimeoutOutcome> {
  const now = deps.now ? deps.now() : new Date();
  const outcome = await handleTimeout(deps.db, job.assignmentId, now);
  if (outcome === 'ESCALATED') {
    await notifyEscalation(deps, job.ticketId);
  }
  if (outcome === 'REASSIGNED') {
    const next = await deps.db.query(
      `select id from assignments where ticket_id = $1 and status = 'SENT' order by created_at desc limit 1`,
      [job.ticketId],
    );
    if (next.rowCount) await pushAssignment(deps, String(next.rows[0].id));
  }
  return outcome;
}

// Run by the cron tick. Repairs what a crash or lost response leaves behind:
// - an assignment sent over a minute ago that was never pushed is pushed now;
// - a pushed assignment whose window closed is timed out.
// Both calls are idempotent: a second run finds nothing to do.
export async function sweepStuck(deps: LineDeps, now: Date): Promise<number> {
  let handled = 0;
  const unpushed = await deps.db.query(
    `select a.id from assignments a
      where a.status = 'SENT' and a.sent_at < $1::timestamptz - interval '1 minute'
        and not exists (select 1 from events e where e.assignment_id = a.id and e.action = 'PUSHED')`,
    [now],
  );
  for (const r of unpushed.rows) {
    if (await pushIfStillUnpushed(deps, String(r.id))) handled++;
  }

  // Lapsed: the window is the ticket's urgency timeout after the latest PUSHED event.
  const pushed = await deps.db.query(
    `select a.id, a.ticket_id, t.urgency, max(e.at) as pushed_at
       from assignments a
       join tickets t on t.id = a.ticket_id
       join events e on e.assignment_id = a.id and e.action = 'PUSHED'
      where a.status = 'SENT'
      group by a.id, a.ticket_id, t.urgency`,
  );
  for (const r of pushed.rows) {
    const closesAt = new Date(r.pushed_at).getTime() + timeoutMinutes(r.urgency) * 60_000;
    if (closesAt > now.getTime()) continue;
    // handleTimeout locks the rows, so a second tick doing the same gets NOOP.
    const outcome = await processTimeout(deps, { ticketId: String(r.ticket_id), assignmentId: String(r.id) });
    if (outcome !== 'NOOP') handled++;
  }
  return handled;
}
