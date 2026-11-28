import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { listCategories, shorten, ticketSummary } from '../reports/categories.js';
import { parseReportText } from '../reports/parseText.js';
import { submitReport } from '../reports/submit.js';
import { notifyAssignment, type Notifier } from './notifier.js';
import { handleStaffAction, type StaffAction, type StaffActionResult } from './staffActions.js';
import { buildProgressCard } from './flex.js';

export interface LineDeps {
  db: Pool;
  notifier: Notifier;
  now?: () => Date;
  // Public address of the web app, used for links in messages (APP_BASE_URL).
  baseUrl?: string;
}

const STAFF_ACTIONS: StaffAction[] = ['ACCEPT', 'DECLINE', 'ARRIVED', 'DONE'];
const DECLINE_REASONS = ['UNAVAILABLE_OTHER_ROOM', 'UNAVAILABLE_OTHER'] as const;
const HELP_TEXT =
  'กดเมนู "แจ้งปัญหาห้อง" เพื่อแจ้งปัญหา หรือพิมพ์: แจ้ง <รหัสห้อง> <หมวด> <อาการ> [ด่วน] เช่น "แจ้ง LAW-205 internet เน็ตหลุดทั้งห้อง"';

const text = (t: string) => ({ type: 'text', text: t });

function clock(deps: LineDeps): Date {
  return deps.now ? deps.now() : new Date();
}

// Pushes an assignment's card. A failed push moves on to the substitute, which is
// pushed the same way; when nobody is left, the coordinators are told. Timers are
// not scheduled here: the cron tick derives them from the PUSHED event's time.
export async function pushAssignment(deps: LineDeps, assignmentId: string): Promise<void> {
  const outcome = await notifyAssignment(
    { db: deps.db, notifier: deps.notifier, onDispatched: (id) => pushAssignment(deps, id) },
    assignmentId,
    clock(deps),
  );
  if (outcome !== 'ESCALATED') return;
  const ticketId = (await deps.db.query(`select ticket_id from assignments where id = $1`, [assignmentId])).rows[0]
    .ticket_id;
  await notifyEscalation(deps, String(ticketId));
}

// Tells every active coordinator and shift supervisor who can receive LINE messages
// that a ticket has no one to take it. Returns how many were told.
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
      where role in ('coordinator', 'shift_supervisor') and status = 'ACTIVE'
        and line_user_id is not null and line_blocked_at is null`,
  );
  const summary = await ticketSummary(deps.db, ticketId);
  const symptom = summary.firstNote ? ` อาการ: ${shorten(summary.firstNote, 80)}` : '';
  const body =
    `งานถูกยกระดับ ห้อง ${info.building} ${info.room_no} (${summary.categoryLabel}${info.urgency === 'urgent' ? ', ด่วน' : ''})${symptom} ` +
    `ยังไม่มีเจ้าหน้าที่รับ กรุณาจัดการ`;
  let told = 0;
  for (const p of people.rows) {
    const r = await deps.notifier.push(p.line_user_id, [text(body)], { retryKey: randomUUID() });
    if (r.ok) told++;
  }
  return told;
}

// Answers the user's own action: reply when LINE gave a reply token (free), else push.
async function respond(deps: LineDeps, event: any, messages: object[]): Promise<void> {
  if (event.replyToken) {
    await deps.notifier.reply(event.replyToken, messages);
  } else if (event.source?.userId) {
    await deps.notifier.push(event.source.userId, messages, { retryKey: randomUUID() });
  }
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
    case 'ACCEPT': return 'รับงานแล้ว เมื่อถึงห้องหรือเสร็จงาน กดปุ่มในการ์ดด้านล่าง';
    case 'DECLINE': return 'รับทราบ ส่งต่อให้เจ้าหน้าที่คนถัดไปแล้ว';
    case 'ARRIVED': return 'บันทึกการถึงห้องแล้ว';
    case 'DONE': return 'บันทึกเสร็จงานแล้ว ขอบคุณ';
  }
}

const CONSENT_TEXT =
  'ระบบยังไม่ได้รับสิทธิ์เข้าถึงข้อมูลโปรไฟล์ LINE ของคุณ กรุณากดยินยอมในหน้าที่ LINE แสดง แล้วส่งข้อความอีกครั้ง';

// Routes one LINE webhook event. Event types the system does not know are ignored,
// as LINE may add new ones without notice.
export function createLineHandler(deps: LineDeps): (event: any) => Promise<void> {
  return async (event) => {
    const userId: string | undefined = event?.source?.userId;
    switch (event?.type) {
      case 'follow':
        if (userId) await deps.db.query(`update staff set line_blocked_at = null where line_user_id = $1`, [userId]);
        return;
      case 'unfollow':
        if (userId) {
          await deps.db.query(`update staff set line_blocked_at = $2 where line_user_id = $1`, [userId, clock(deps)]);
        }
        return;
      case 'unsend':
        // A symptom the reporter typed is personal data: delete it with the message.
        if (event.unsend?.messageId) {
          await deps.db.query(`delete from ticket_notes where line_message_id = $1`, [String(event.unsend.messageId)]);
        }
        return;
      case 'postback':
      case 'message':
        if (!userId) {
          // No user ID means the user has not consented to profile access.
          await respond(deps, event, [text(CONSENT_TEXT)]);
          return;
        }
        if (event.type === 'postback') await handlePostback(deps, event, userId);
        else if (event.message?.type === 'text') await handleText(deps, event, userId, String(event.message.text));
        return;
      default:
        return;
    }
  };
}

async function handlePostback(deps: LineDeps, event: any, userId: string): Promise<void> {
  const params = new URLSearchParams(String(event.postback?.data ?? ''));
  const action = params.get('action') as StaffAction | null;
  const aid = params.get('aid');
  if (!action || !aid || !STAFF_ACTIONS.includes(action)) return;
  const rawReason = params.get('reason');
  const reason = DECLINE_REASONS.find((r) => r === rawReason);

  const { result } = await handleStaffAction(
    deps.db,
    {
      onDispatched: (id) => pushAssignment(deps, id),
      onEscalated: (tid) => notifyEscalation(deps, tid).then(() => undefined),
    },
    { lineUserId: userId, assignmentId: aid, action, reason, at: clock(deps) },
  );

  // One reply carries both the answer and, after an accept, the arrived/done card.
  const messages: object[] = [text(staffReplyFor(action, result))];
  if (action === 'ACCEPT' && result === 'OK') messages.push(buildProgressCard(aid));
  await respond(deps, event, messages);
}

async function handleText(deps: LineDeps, event: any, userId: string, body: string): Promise<void> {
  const parsed = parseReportText(body, await listCategories(deps.db, { activeOnly: true }));
  if (!parsed) {
    await respond(deps, event, [text(HELP_TEXT)]);
    return;
  }
  const room = await deps.db.query(`select id from rooms where building || '-' || room_no = $1`, [parsed.roomCode]);
  if (room.rowCount === 0) {
    await respond(deps, event, [text(`ไม่พบห้อง ${parsed.roomCode} กรุณาตรวจรหัสห้องอีกครั้ง`)]);
    return;
  }

  const outcome = await submitReport(
    deps,
    {
      reporterLineId: userId,
      roomId: String(room.rows[0].id),
      category: parsed.category,
      description: parsed.description,
      lineMessageId: event.message?.id ? String(event.message.id) : undefined,
      urgency: parsed.urgent ? 'urgent' : 'normal',
    },
    parsed.roomCode,
  );
  await respond(deps, event, [text(outcome.message)]);
  await outcome.followUp();
}
