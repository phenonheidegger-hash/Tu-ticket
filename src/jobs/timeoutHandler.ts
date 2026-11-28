import { dispatchNext, withTx } from '../assign/engine.js';
import { writeEvent, type Queryable } from '../events/writeEvent.js';

export type TimeoutOutcome = 'REASSIGNED' | 'ESCALATED' | 'NOOP';

// Called when an assignment's response window closes. Does nothing unless the
// ticket is still NOTIFIED and the assignment is still SENT, so a timer that
// fires after the staff member already answered cannot reassign the ticket.
export async function handleTimeout(
  db: Queryable,
  assignmentId: string,
  now: Date,
): Promise<TimeoutOutcome> {
  return withTx(db, async (c) => {
    const found = await c.query('select ticket_id from assignments where id = $1', [assignmentId]);
    if (found.rowCount === 0) throw new Error(`assignment not found: ${assignmentId}`);
    const ticketId = String(found.rows[0].ticket_id);

    // Lock order: ticket, then assignment (same order as dispatchNext).
    const ticket = await c.query('select status from tickets where id = $1 for update', [ticketId]);
    if (ticket.rows[0].status !== 'NOTIFIED') return 'NOOP';

    const asg = await c.query('select status from assignments where id = $1 for update', [assignmentId]);
    if (asg.rows[0].status !== 'SENT') return 'NOOP';

    await c.query(`update assignments set status = 'TIMED_OUT' where id = $1`, [assignmentId]);
    await writeEvent(c, { ticketId, assignmentId, actor: 'system', action: 'TIMED_OUT' });

    const next = await dispatchNext(c, ticketId, now);
    return next ? 'REASSIGNED' : 'ESCALATED';
  });
}
