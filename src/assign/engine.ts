import { Pool, type PoolClient } from 'pg';
import { canTransitionTicket, type TicketStatus } from '../domain/status.js';
import { writeEvent, type Queryable } from '../events/writeEvent.js';
import { selectCandidates } from './candidates.js';

export interface Assignment {
  id: string;
  ticketId: string;
  staffId: string;
  role: 'primary' | 'substitute';
  parentAssignmentId: string | null;
  status: string;
}

// Runs fn inside one transaction. A Pool gets a fresh client; a PoolClient is
// assumed to be inside a transaction already and is used as-is.
export async function withTx<T>(db: Queryable, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  // A PoolClient also has connect(), so test for the Pool class itself.
  if (db instanceof Pool) {
    const client = await db.connect();
    try {
      await client.query('begin');
      const result = await fn(client);
      await client.query('commit');
      return result;
    } catch (err) {
      await client.query('rollback');
      throw err;
    } finally {
      client.release();
    }
  }
  return fn(db as PoolClient);
}

async function lockTicket(c: PoolClient, ticketId: string): Promise<{ room_id: string; status: TicketStatus }> {
  const res = await c.query(`select room_id, status from tickets where id = $1 for update`, [ticketId]);
  if (res.rowCount === 0) throw new Error(`ticket not found: ${ticketId}`);
  return res.rows[0];
}

async function moveTicket(c: PoolClient, ticketId: string, from: TicketStatus, to: TicketStatus): Promise<void> {
  if (!canTransitionTicket(from, to)) throw new Error(`illegal ticket transition ${from} -> ${to}`);
  await c.query(`update tickets set status = $2, updated_at = now() where id = $1`, [ticketId, to]);
}

function toAssignment(r: any): Assignment {
  return {
    id: String(r.id),
    ticketId: String(r.ticket_id),
    staffId: String(r.staff_id),
    role: r.role,
    parentAssignmentId: r.parent_assignment_id ? String(r.parent_assignment_id) : null,
    status: r.status,
  };
}

// Sends the ticket to the next eligible staff member who has not yet had it.
// Returns null and escalates the ticket when nobody is left.
export async function dispatchNext(db: Queryable, ticketId: string, now: Date): Promise<Assignment | null> {
  return withTx(db, async (c) => {
    const ticket = await lockTicket(c, ticketId);
    if (ticket.status !== 'NEW' && ticket.status !== 'NOTIFIED') {
      throw new Error(`cannot dispatch a ticket in status ${ticket.status}`);
    }

    const tried = await c.query(
      `select id, staff_id from assignments where ticket_id = $1 order by created_at, id`,
      [ticketId],
    );
    const triedStaff = new Set(tried.rows.map((r) => String(r.staff_id)));
    const candidates = await selectCandidates(c, ticket.room_id, now);
    const next = candidates.find((s) => !triedStaff.has(s.id));

    if (!next) {
      await moveTicket(c, ticketId, ticket.status, 'ESCALATED');
      await writeEvent(c, { ticketId, actor: 'system', action: 'ESCALATED' });
      return null;
    }

    const parent = tried.rows.length ? String(tried.rows[tried.rows.length - 1].id) : null;
    const ins = await c.query(
      `insert into assignments (ticket_id, staff_id, role, parent_assignment_id, status, sent_at)
       values ($1, $2, $3, $4, 'SENT', $5)
       returning id, ticket_id, staff_id, role, parent_assignment_id, status`,
      [ticketId, next.id, parent ? 'substitute' : 'primary', parent, now],
    );
    if (ticket.status === 'NEW') await moveTicket(c, ticketId, 'NEW', 'NOTIFIED');
    const assignment = toAssignment(ins.rows[0]);
    await writeEvent(c, { ticketId, assignmentId: assignment.id, actor: 'system', action: 'SENT' });
    return assignment;
  });
}

// Supervisor or coordinator assigns a named staff member, replacing any
// pending assignment. Any staff member may be chosen (ruling, Task 4).
export async function overrideAssign(
  db: Queryable,
  ticketId: string,
  staffId: string,
  actor: string,
): Promise<Assignment> {
  return withTx(db, async (c) => {
    const ticket = await lockTicket(c, ticketId);
    if (ticket.status !== 'NOTIFIED' && ticket.status !== 'ESCALATED' && ticket.status !== 'ACCEPTED') {
      throw new Error(`cannot override a ticket in status ${ticket.status}`);
    }

    const pending = await c.query(
      `update assignments set status = 'REPLACED', overridden_by = $2
        where ticket_id = $1 and status in ('SENT', 'ACCEPTED')
        returning id`,
      [ticketId, actor],
    );
    for (const row of pending.rows) {
      await writeEvent(c, { ticketId, assignmentId: String(row.id), actor, action: 'REPLACED' });
    }

    const last = await c.query(
      `select id from assignments where ticket_id = $1 order by created_at desc, id desc limit 1`,
      [ticketId],
    );
    const parent = last.rowCount ? String(last.rows[0].id) : null;
    const ins = await c.query(
      `insert into assignments (ticket_id, staff_id, role, parent_assignment_id, status, sent_at)
       values ($1, $2, 'substitute', $3, 'SENT', now())
       returning id, ticket_id, staff_id, role, parent_assignment_id, status`,
      [ticketId, staffId, parent],
    );
    if (ticket.status === 'ESCALATED') await moveTicket(c, ticketId, 'ESCALATED', 'NOTIFIED');
    if (ticket.status === 'ACCEPTED') await moveTicket(c, ticketId, 'ACCEPTED', 'NOTIFIED');
    const assignment = toAssignment(ins.rows[0]);
    await writeEvent(c, {
      ticketId,
      assignmentId: assignment.id,
      actor,
      action: 'OVERRIDE',
      payload: { staffId },
    });
    return assignment;
  });
}
