import type { Pool, PoolClient } from 'pg';

// Anything that can run a query: a pool, or a client inside a transaction.
export type Queryable = Pool | PoolClient;

export interface EventInput {
  ticketId: string;
  assignmentId?: string;
  actor: string;
  action: string;
  payload?: object;
}

// The only function that writes the events table. Time comes from the
// database clock (now()), so the log's timestamps cannot be set by callers.
export async function writeEvent(
  db: Queryable,
  e: EventInput,
): Promise<{ id: string; at: Date }> {
  const res = await db.query<{ id: string; at: Date }>(
    `insert into events (ticket_id, assignment_id, actor, action, payload)
     values ($1, $2, $3, $4, $5)
     returning id, at`,
    [e.ticketId, e.assignmentId ?? null, e.actor, e.action, e.payload ?? {}],
  );
  return { id: String(res.rows[0].id), at: res.rows[0].at };
}
