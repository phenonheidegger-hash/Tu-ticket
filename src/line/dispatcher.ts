import type { Pool } from 'pg';
import { dispatchNext } from '../assign/engine.js';
import { scheduleTimeout, type JobQueue } from '../jobs/queue.js';
import { timeoutMinutes } from '../settings.js';
import { handleReport } from './reportFlow.js';
import { notifyAssignment, type Notifier } from './notifier.js';
import { handleStaffAction, type StaffAction, type StaffActionResult } from './staffActions.js';
import { buildProgressCard } from './flex.js';

export interface LineDeps {
  db: Pool;
  notifier: Notifier;
  queue: JobQueue;
  now?: () => Date;
}

const STAFF_ACTIONS: StaffAction[] = ['ACCEPT', 'DECLINE', 'ARRIVED', 'DONE'];
const DECLINE_REASONS = ['UNAVAILABLE_OTHER_ROOM', 'UNAVAILABLE_OTHER'] as const;
const REPORT_PATTERN = /^แจ้ง\s+(\S+)\s+(\S+)(\s+ด่วน)?\s*$/;

function clock(deps: LineDeps): Date {
  return deps.now ? deps.now() : new Date();
}

// Pushes an assignment's card and, if it went out, schedules its response timer.
// A failed push moves on to the substitute, which is handled the same way. When
// nobody is left, the coordinators are told.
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
  const row = (
    await deps.db.query(
      `select a.ticket_id, t.urgency from assignments a join tickets t on t.id = a.ticket_id where a.id = $1`,
      [assignmentId],
    )
  ).rows[0];
  if (outcome === 'ESCALATED') {
    await notifyEscalation(deps, String(row.ticket_id));
    return;
  }
  if (outcome !== 'SENT') return;
  await scheduleTimeout(deps.queue, String(row.ticket_id), assignmentId, timeoutMinutes(row.urgency));
}

// Tells every active coordinator and shift supervisor who has a LINE account that a
// ticket has no one to take it. Returns how many were told (review fix 2).
export async function notifyEscalation(deps: LineDeps, ticketId: string): Promise<number> {
  const info = (
    await deps.db.query(
      `select r.building, r.room_no, t.category, t.urgency
         from tickets t join rooms r on r.id = t.room_id where t.id = $1`,
      [ticketId],
    )
  ).rows[0];
  const people = await deps.db.query(
    `select line_user_id from staff
      where role in ('coordinator', 'shift_supervisor') and status = 'ACTIVE' and line_user_id is not null`,
  );
  const text =
    `งานถูกยกระดับ ห้อง ${info.building} ${info.room_no} (${info.category}${info.urgency === 'urgent' ? ', ด่วน' : ''}) ` +
    `ยังไม่มีเจ้าหน้าที่รับ กรุณาจัดการ`;
  for (const p of people.rows) {
    await deps.notifier.push(p.line_user_id, [{ type: 'text', text }]);
  }
  return people.rowCount ?? 0;
}

async function reply(deps: LineDeps, lineUserId: string, text: string): Promise<void> {
  await deps.notifier.push(lineUserId, [{ type: 'text', text }]);
}

const STAFF_REPLY: Record<StaffActionResult, string> = {
  OK: 'บันทึกแล้ว',
  ALREADY: 'รายการนี้บันทึกไว้แล้ว',
  FORBIDDEN: 'งานนี้ไม่ได้มอบหมายให้คุณ',
  REASSIGNED: 'งานนี้ถูกส่งต่อให้เจ้าหน้าที่คนอื่นแล้ว',
  TICKET_CLOSED: 'งานนี้ปิดแล้ว',
};

function staffReplyFor(action: StaffAction, result: StaffActionResult): string {
  if (result !== 'OK') return STAFF_REPLY[result];
  switch (action) {
    case 'ACCEPT': return 'รับงานแล้ว เมื่อถึงห้องหรือเสร็จงาน กดปุ่มในการ์ดด้านบน';
    case 'DECLINE': return 'รับทราบ ส่งต่อให้เจ้าหน้าที่คนถัดไปแล้ว';
    case 'ARRIVED': return 'บันทึกการถึงห้องแล้ว';
    case 'DONE': return 'บันทึกเสร็จงานแล้ว ขอบคุณ';
  }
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
  const rawReason = params.get('reason');
  const reason = DECLINE_REASONS.find((r) => r === rawReason);
  const userId: string = event.source.userId;

  const { result } = await handleStaffAction(
    deps.db,
    {
      onDispatched: (id) => notifyAndSchedule(deps, id),
      onEscalated: (tid) => notifyEscalation(deps, tid).then(() => undefined),
    },
    { lineUserId: userId, assignmentId: aid, action, reason, at: clock(deps) },
  );

  await reply(deps, userId, staffReplyFor(action, result));
  // After accepting, the card with arrived and done buttons follows (review fix 1).
  if (action === 'ACCEPT' && result === 'OK') {
    await deps.notifier.push(userId, [buildProgressCard(aid)]);
  }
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
    return;
  }
  // Nobody was available at all: say what really happened (review fix 2).
  const told = await notifyEscalation(deps, res.ticketId);
  await reply(
    deps,
    userId,
    told > 0
      ? 'รับเรื่องแล้ว ขณะนี้ยังไม่มีเจ้าหน้าที่ว่าง ได้แจ้งผู้ประสานงานและหัวหน้าเวรแล้ว'
      : 'รับเรื่องแล้ว ขณะนี้ยังไม่มีเจ้าหน้าที่ว่าง และยังไม่มีผู้ประสานงานที่ลงทะเบียนในระบบ',
  );
}
