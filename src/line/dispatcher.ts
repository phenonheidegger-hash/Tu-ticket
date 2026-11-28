import type { Pool } from 'pg';
import { dispatchNext } from '../assign/engine.js';
import { scheduleTimeout, type JobQueue } from '../jobs/queue.js';
import { timeoutMinutes } from '../settings.js';
import { handleReport } from './reportFlow.js';
import { notifyAssignment, type Notifier } from './notifier.js';
import { handleStaffAction, type StaffAction } from './staffActions.js';

export interface LineDeps {
  db: Pool;
  notifier: Notifier;
  queue: JobQueue;
  now?: () => Date;
}

const STAFF_ACTIONS: StaffAction[] = ['ACCEPT', 'DECLINE', 'ARRIVED', 'DONE'];
const REPORT_PATTERN = /^แจ้ง\s+(\S+)\s+(\S+)(\s+ด่วน)?\s*$/;

function clock(deps: LineDeps): Date {
  return deps.now ? deps.now() : new Date();
}

// Pushes an assignment's card and, if it went out, schedules its response timer.
// A failed push moves on to the substitute, which is handled the same way.
export async function notifyAndSchedule(deps: LineDeps, assignmentId: string): Promise<void> {
  const outcome = await notifyAssignment(
    {
      db: deps.db,
      notifier: deps.notifier,
      onDispatched: (id) => notifyAndSchedule(deps, id),
    },
    assignmentId,
    clock(deps),
  );
  if (outcome !== 'SENT') return;
  const row = (
    await deps.db.query(
      `select a.ticket_id, t.urgency from assignments a join tickets t on t.id = a.ticket_id where a.id = $1`,
      [assignmentId],
    )
  ).rows[0];
  await scheduleTimeout(
    deps.queue,
    String(row.ticket_id),
    assignmentId,
    timeoutMinutes(row.urgency),
  );
}

async function reply(deps: LineDeps, lineUserId: string, text: string): Promise<void> {
  await deps.notifier.push(lineUserId, [{ type: 'text', text }]);
}

// Routes one LINE webhook event. Postbacks from cards are staff actions; text
// starting with "แจ้ง" is a report: "แจ้ง <รหัสห้อง> <ประเภท> [ด่วน]".
export function createLineHandler(deps: LineDeps): (event: any) => Promise<void> {
  return async (event) => {
    if (event?.type === 'postback') {
      await handlePostback(deps, event);
      return;
    }
    if (event?.type === 'message' && event.message?.type === 'text') {
      await handleText(deps, event.source.userId, String(event.message.text));
    }
    // Other event types (follow, unfollow, ...) are ignored in this version.
  };
}

async function handlePostback(deps: LineDeps, event: any): Promise<void> {
  const params = new URLSearchParams(String(event.postback?.data ?? ''));
  const action = params.get('action') as StaffAction | null;
  const aid = params.get('aid');
  if (!action || !aid || !STAFF_ACTIONS.includes(action)) return;
  await handleStaffAction(
    deps.db,
    { onDispatched: (id) => notifyAndSchedule(deps, id) },
    { lineUserId: event.source.userId, assignmentId: aid, action, at: clock(deps) },
  );
}

async function handleText(deps: LineDeps, userId: string, text: string): Promise<void> {
  const m = REPORT_PATTERN.exec(text.trim());
  if (!m) {
    await reply(deps, userId, 'พิมพ์เพื่อแจ้งปัญหา: แจ้ง <รหัสห้อง> <ประเภท> [ด่วน] เช่น "แจ้ง LAW-205 MIC"');
    return;
  }
  const [, roomCode, category, urgentFlag] = m;
  const room = await deps.db.query(
    `select id from rooms where building || '-' || room_no = $1`,
    [roomCode],
  );
  if (room.rowCount === 0) {
    await reply(deps, userId, `ไม่พบห้อง ${roomCode} กรุณาตรวจรหัสห้องอีกครั้ง`);
    return;
  }

  const now = clock(deps);
  const res = await handleReport(deps.db, {
    reporterLineId: userId,
    roomId: String(room.rows[0].id),
    category,
    urgency: urgentFlag ? 'urgent' : 'normal',
    today: now,
  });
  if (res.kind === 'REJECTED') {
    await reply(deps, userId, res.message);
    return;
  }

  const next = await dispatchNext(deps.db, res.ticketId, now);
  if (next) {
    await notifyAndSchedule(deps, next.id);
  } else {
    await reply(deps, userId, 'รับเรื่องแล้ว แต่ยังไม่มีเจ้าหน้าที่ว่าง ระบบได้แจ้งผู้ประสานงานแล้ว');
  }
}
