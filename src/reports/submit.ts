import { dispatchNext } from '../assign/engine.js';
import { notifyEscalation, pushAssignment, type LineDeps } from '../line/dispatcher.js';
import { handleReport, type ReportInput } from '../line/reportFlow.js';

export interface ReportOutcome {
  kind: 'TICKET' | 'DUPLICATE' | 'REJECTED';
  // The answer for the reporter (a chat reply, or the LIFF page).
  message: string;
  // Work to run after answering: the first card push. The chat path replies first
  // because the reply token is short-lived; the card push is not.
  followUp: () => Promise<void>;
}

const noop = async () => {};

// Shared by the chat command and the LIFF form.
export async function submitReport(
  deps: LineDeps,
  input: Omit<ReportInput, 'today'>,
  roomLabel: string,
): Promise<ReportOutcome> {
  const now = deps.now ? deps.now() : new Date();
  const res = await handleReport(deps.db, { ...input, today: now });
  if (res.kind === 'REJECTED') return { kind: 'REJECTED', message: res.message, followUp: noop };
  if (res.kind === 'DUPLICATE') {
    return { kind: 'DUPLICATE', message: 'มีผู้แจ้งเรื่องนี้แล้ว เจ้าหน้าที่กำลังดำเนินการ', followUp: noop };
  }

  const next = await dispatchNext(deps.db, res.ticketId, now);
  if (next) {
    return {
      kind: 'TICKET',
      message: `รับเรื่องแล้ว ห้อง ${roomLabel} กำลังแจ้งเจ้าหน้าที่เวร`,
      followUp: () => pushAssignment(deps, next.id),
    };
  }
  const told = await notifyEscalation(deps, res.ticketId);
  return {
    kind: 'TICKET',
    message:
      told > 0
        ? 'รับเรื่องแล้ว ขณะนี้ยังไม่มีเจ้าหน้าที่ว่าง ได้แจ้งผู้ประสานงานและหัวหน้าเวรแล้ว'
        : 'รับเรื่องแล้ว ขณะนี้ยังไม่มีเจ้าหน้าที่ว่าง และยังไม่มีผู้ประสานงานที่ลงทะเบียนในระบบ',
    followUp: noop,
  };
}
