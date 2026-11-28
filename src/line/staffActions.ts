import { dispatchNext, withTx } from '../assign/engine.js';
import { canTransitionTicket, type TicketStatus } from '../domain/status.js';
import { writeEvent, type Queryable } from '../events/writeEvent.js';
import type { PoolClient } from 'pg';

export type StaffAction = 'ACCEPT' | 'DECLINE' | 'ARRIVED' | 'DONE';
export type StaffActionResult = 'OK' | 'ALREADY' | 'FORBIDDEN' | 'REASSIGNED' | 'TICKET_CLOSED';

export interface StaffActionInput {
  lineUserId: string;
  assignmentId: string;
  action: StaffAction;
  reason?: 'UNAVAILABLE_OTHER_ROOM' | 'UNAVAILABLE_OTHER';
  at: Date;
}

export interface StaffActionDeps {
  // Called with the substitute's assignment id after a decline, once the
  // transaction has committed, so the caller can push the substitute's card.
  onDispatched?: (assignmentId: string) => Promise<void>;
}

async function moveTicket(c: PoolClient, ticketId: string, from: TicketStatus, to: TicketStatus): Promise<void> {
  if (!canTransitionTicket(from, to)) throw new Error(`illegal ticket transition ${from} -> ${to}`);
  await c.query(`update tickets set status = $2, updated_at = now() where id = $1`, [ticketId, to]);
}

// Applies one staff button press. Every press is checked against the current
// state under row locks, so a repeated tap returns ALREADY and writes nothing.
export async function handleStaffAction(
  db: Queryable,
  deps: StaffActionDeps,
  input: StaffActionInput,
): Promise<{ result: StaffActionResult }> {
  let substitute: string | null = null;

  const result = await withTx(db, async (c): Promise<StaffActionResult> => {
    const base = await c.query(
      `select a.ticket_id, s.line_user_id
         from assignments a join staff s on s.id = a.staff_id
        where a.id = $1`,
      [input.assignmentId],
    );
    if (base.rowCount === 0) return 'FORBIDDEN';
    const ticketId = String(base.rows[0].ticket_id);
    if (base.rows[0].line_user_id !== input.lineUserId) return 'FORBIDDEN';

    // Lock order: ticket, then assignment (same as handleTimeout).
    const t = await c.query('select room_id, status from tickets where id = $1 for update', [ticketId]);
    const ticketStatus = t.rows[0].status as TicketStatus;
    const roomId = String(t.rows[0].room_id);
    const a = await c.query('select status from assignments where id = $1 for update', [input.assignmentId]);
    const status: string = a.rows[0].status;

    if (ticketStatus === 'CLOSED' || ticketStatus === 'CANCELLED') return 'TICKET_CLOSED';

    switch (input.action) {
      case 'ACCEPT': {
        if (status === 'ACCEPTED') return 'ALREADY';
        if (status !== 'SENT' || ticketStatus !== 'NOTIFIED') return 'REASSIGNED';
        await c.query(
          `update assignments set status = 'ACCEPTED', accepted_at = $2 where id = $1`,
          [input.assignmentId, input.at],
        );
        await moveTicket(c, ticketId, 'NOTIFIED', 'ACCEPTED');
        await writeEvent(c, { ticketId, assignmentId: input.assignmentId, actor: 'staff', action: 'ACCEPTED' });
        return 'OK';
      }

      case 'DECLINE': {
        if (status === 'DECLINED') return 'ALREADY';
        if (status !== 'SENT' || ticketStatus !== 'NOTIFIED') return 'REASSIGNED';
        const reason = input.reason ?? 'UNAVAILABLE_OTHER';
        await c.query(
          `update assignments set status = 'DECLINED', decline_reason = $2 where id = $1`,
          [input.assignmentId, reason],
        );
        await writeEvent(c, {
          ticketId,
          assignmentId: input.assignmentId,
          actor: 'staff',
          action: 'DECLINED',
          payload: { reason },
        });
        const next = await dispatchNext(c, ticketId, input.at);
        if (next) substitute = next.id;
        return 'OK';
      }

      case 'ARRIVED': {
        if (status === 'ARRIVED') return 'ALREADY';
        if (status !== 'ACCEPTED' || ticketStatus !== 'ACCEPTED') return 'REASSIGNED';
        await c.query(
          `update assignments set status = 'ARRIVED', arrived_at = $2 where id = $1`,
          [input.assignmentId, input.at],
        );
        await moveTicket(c, ticketId, 'ACCEPTED', 'ON_SITE');
        await c.query(
          `insert into room_visits (staff_id, room_id, ticket_id, arrived_at)
           select staff_id, $2, $3, $4 from assignments where id = $1`,
          [input.assignmentId, roomId, ticketId, input.at],
        );
        await writeEvent(c, { ticketId, assignmentId: input.assignmentId, actor: 'staff', action: 'ARRIVED' });
        return 'OK';
      }

      case 'DONE': {
        if (status === 'DONE') return 'ALREADY';
        if (status !== 'ARRIVED' && status !== 'ACCEPTED') return 'REASSIGNED';
        const skippedArrival = status === 'ACCEPTED';
        await c.query(
          `update assignments set status = 'DONE', done_at = $2 where id = $1`,
          [input.assignmentId, input.at],
        );
        if (skippedArrival) {
          // Staff pressed DONE without ARRIVED: record the step so the ticket path stays legal.
          await moveTicket(c, ticketId, 'ACCEPTED', 'ON_SITE');
        }
        await moveTicket(c, ticketId, 'ON_SITE', 'RESOLVED');
        await moveTicket(c, ticketId, 'RESOLVED', 'CLOSED');
        await c.query(
          `update room_visits set left_at = $2 where ticket_id = $1 and left_at is null`,
          [ticketId, input.at],
        );
        await writeEvent(c, {
          ticketId,
          assignmentId: input.assignmentId,
          actor: 'staff',
          action: 'DONE',
          payload: { skippedArrival },
        });
        return 'OK';
      }
    }
  });

  if (substitute && deps.onDispatched) await deps.onDispatched(substitute);
  return { result };
}
