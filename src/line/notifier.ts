import { randomUUID } from 'node:crypto';
import { dispatchNext, withTx } from '../assign/engine.js';
import { writeEvent, type Queryable } from '../events/writeEvent.js';
import { buildTicketCard } from './flex.js';
import { ticketSummary } from '../reports/categories.js';

export type PushResult = { ok: true } | { ok: false; reason: 'NOT_FRIEND' | 'QUOTA' | 'OTHER' };

export interface Notifier {
  // push: messages the system sends on its own (cards, notices, summaries).
  push(lineUserId: string, messages: object[], opts?: { retryKey?: string }): Promise<PushResult>;
  // reply: answers to something the user just did; free of the push quota.
  reply(replyToken: string, messages: object[]): Promise<PushResult>;
}

export type NotifyOutcome = 'SENT' | 'REASSIGNED' | 'ESCALATED' | 'NOOP';

export interface NotifyDeps {
  db: Queryable;
  notifier: Notifier;
  // Ruling (Task 6): a substitute created after a failed push is pushed by the
  // caller through this hook, after the transaction commits. Tests omit it.
  onDispatched?: (assignmentId: string) => Promise<void>;
}

// Pushes the ticket card for one assignment. If the push fails (not a friend,
// quota, other), the assignment is closed as DECLINED with a PUSH_FAILED reason,
// so KPI does not count it as staff fault, and the ticket moves on at once.
export async function notifyAssignment(
  deps: NotifyDeps,
  assignmentId: string,
  now: Date,
): Promise<NotifyOutcome> {
  const loaded = await deps.db.query(
    `select a.status, a.ticket_id, a.push_retry_key, t.category, t.urgency, t.created_at,
            r.building, r.room_no, s.line_user_id, s.line_blocked_at
       from assignments a
       join tickets t on t.id = a.ticket_id
       join rooms r on r.id = t.room_id
       join staff s on s.id = a.staff_id
      where a.id = $1`,
    [assignmentId],
  );
  if (loaded.rowCount === 0) throw new Error(`assignment not found: ${assignmentId}`);
  const row = loaded.rows[0];
  if (row.status !== 'SENT') return 'NOOP';

  const summary = await ticketSummary(deps.db, String(row.ticket_id));
  const card = buildTicketCard(
    {
      roomLabel: `${row.building} ${row.room_no}`,
      categoryLabel: summary.categoryLabel,
      description: summary.firstNote,
      bring: summary.bring,
      extraNotes: summary.extraNotes,
      urgency: row.urgency,
      createdAt: row.created_at,
    },
    assignmentId,
  );

  // LINE rule: never push to a missing or blocked user; treat it as a failed push.
  let result: PushResult;
  if (!row.line_user_id || row.line_blocked_at) {
    result = { ok: false, reason: 'NOT_FRIEND' };
  } else {
    // One retry key per card, kept on the assignment, so any later re-push of the
    // same card (the sweep) cannot deliver it twice.
    let retryKey: string = row.push_retry_key;
    if (!retryKey) {
      const set = await deps.db.query(
        `update assignments set push_retry_key = coalesce(push_retry_key, $2) where id = $1 returning push_retry_key`,
        [assignmentId, randomUUID()],
      );
      retryKey = set.rows[0].push_retry_key;
    }
    result = await deps.notifier.push(row.line_user_id, [card], { retryKey });
  }
  if (result.ok) {
    await writeEvent(deps.db, { ticketId: row.ticket_id, assignmentId, actor: 'system', action: 'PUSHED' });
    return 'SENT';
  }

  const ticketId = String(row.ticket_id);
  const next = await withTx(deps.db, async (c) => {
    await c.query(
      `update assignments set status = 'DECLINED', decline_reason = $2 where id = $1`,
      [assignmentId, `PUSH_FAILED_${result.reason}`],
    );
    await writeEvent(c, {
      ticketId,
      assignmentId,
      actor: 'system',
      action: 'PUSH_FAILED',
      payload: { reason: result.reason },
    });
    return dispatchNext(c, ticketId, now);
  });

  if (!next) return 'ESCALATED';
  if (deps.onDispatched) await deps.onDispatched(next.id);
  return 'REASSIGNED';
}
