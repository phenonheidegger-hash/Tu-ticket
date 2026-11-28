import type { Queryable } from '../events/writeEvent.js';

// The only writer of admin_audit (append-only). Time comes from the database clock.
export async function writeAudit(
  db: Queryable,
  a: { actor: string; action: string; target: string; payload?: object },
): Promise<void> {
  await db.query(
    `insert into admin_audit (actor, action, target, payload) values ($1, $2, $3, $4)`,
    [a.actor, a.action, a.target, a.payload ?? {}],
  );
}
