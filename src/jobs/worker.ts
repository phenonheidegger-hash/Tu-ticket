import { pushAssignment, notifyEscalation, type LineDeps } from '../line/dispatcher.js';
import { handleTimeout, type TimeoutOutcome } from './timeoutHandler.js';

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
    await pushAssignment(deps, String(r.id));
    handled++;
  }

  const lapsed = await deps.db.query(
    `select a.id, a.ticket_id from assignments a
       join events e on e.assignment_id = a.id and e.action = 'PUSHED'
      where a.status = 'SENT'
      group by a.id, a.ticket_id
     having max(e.at) < $1::timestamptz - interval '6 minutes'`,
    [now],
  );
  for (const r of lapsed.rows) {
    await processTimeout(deps, { ticketId: String(r.ticket_id), assignmentId: String(r.id) });
    handled++;
  }
  return handled;
}
