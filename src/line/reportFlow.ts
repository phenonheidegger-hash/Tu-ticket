import { withTx } from '../assign/engine.js';
import { writeEvent, type Queryable } from '../events/writeEvent.js';
import { canReport, type ReportCheck, type PresenterRow, type SessionRow } from '../presenters/access.js';

export interface TicketInput {
  reporterLineId: string;
  roomId: string;
  sessionId?: string;
  category: string;
  urgency: 'normal' | 'urgent';
  reporterType: 'internal' | 'external';
}

// Writes one ticket and its CREATED event. The event actor is the role, not the
// LINE user id, so personal identifiers stay out of the event log.
export async function createTicketFromReport(
  db: Queryable,
  input: TicketInput,
): Promise<{ ticketId: string }> {
  const res = await db.query<{ id: string }>(
    `insert into tickets (room_id, session_id, reporter_type, reporter_line_id, category, urgency)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [input.roomId, input.sessionId ?? null, input.reporterType, input.reporterLineId, input.category, input.urgency],
  );
  const ticketId = String(res.rows[0].id);
  await writeEvent(db, { ticketId, actor: 'reporter', action: 'CREATED' });
  return { ticketId };
}

export interface ReportInput {
  reporterLineId: string;
  roomId: string;
  sessionId?: string;
  category: string;
  // What the reporter typed (1–500 characters after trimming).
  description: string;
  // The chat message it came from, so an unsend can delete it.
  lineMessageId?: string;
  urgency: 'normal' | 'urgent';
  today: Date;
}

export type ReportResult =
  | { kind: 'TICKET'; ticketId: string }
  | { kind: 'DUPLICATE'; ticketId: string }
  | { kind: 'REJECTED'; reason: Exclude<ReportCheck, { ok: true }>['reason']; message: string };

const messages: Record<Exclude<ReportCheck, { ok: true }>['reason'], string> = {
  NOT_APPROVED: 'บัญชีของคุณอยู่ระหว่างรอการอนุมัติจากเจ้าหน้าที่ จึงยังไม่สามารถแจ้งปัญหาได้',
  NOT_YOUR_SESSION: 'คุณสามารถแจ้งได้เฉพาะห้องและคาบที่คุณเป็นวิทยากรเท่านั้น',
  WRONG_DATE: 'แจ้งได้เฉพาะในวันที่มีคาบสอนของคุณ',
};

// Entry point for a LINE report. A LINE user registered as an external presenter
// follows the presenter rules. Anyone else is an internal reporter (student or
// staff) and may report any room. (Ruling, Task 7: see progress ledger.)
export async function handleReport(db: Queryable, input: ReportInput): Promise<ReportResult> {
  const pres = await db.query<PresenterRow & { id: string }>(
    `select id, status from external_presenters where line_user_id = $1`,
    [input.reporterLineId],
  );

  if (pres.rowCount === 0) return openOrMerge(db, input, 'internal');

  const presenter = { id: String(pres.rows[0].id), status: pres.rows[0].status as PresenterRow['status'] };
  const room = await db.query('select id from rooms where id = $1', [input.roomId]);
  // With a session id, use that session. Without one (the webhook never passes it),
  // find this presenter's session in this room on today's Bangkok date (review fix 3).
  let session: SessionRow | null = null;
  const found = input.sessionId
    ? await db.query(
        `select id, room_id, start_at, external_presenter_id from sessions where id = $1`,
        [input.sessionId],
      )
    : await db.query(
        `select id, room_id, start_at, external_presenter_id from sessions
          where room_id = $1 and external_presenter_id = $2
            and (start_at at time zone 'Asia/Bangkok')::date = ($3::timestamptz at time zone 'Asia/Bangkok')::date
          order by start_at limit 1`,
        [input.roomId, presenter.id, input.today],
      );
  if (found.rowCount) {
    const s = found.rows[0];
    session = {
      id: String(s.id),
      roomId: String(s.room_id),
      startAt: s.start_at,
      externalPresenterId: s.external_presenter_id ? String(s.external_presenter_id) : null,
    };
  }

  const check = canReport(presenter, { id: input.roomId }, session, input.today);
  if (!check.ok) {
    return { kind: 'REJECTED', reason: check.reason, message: messages[check.reason] };
  }
  return openOrMerge(db, input, 'external');
}

const CLOSED_STATUSES = ['RESOLVED', 'CLOSED', 'CANCELLED'];

// One open ticket per room and category: a later report becomes a note on it. The
// advisory lock makes two reports arriving together see each other.
async function openOrMerge(
  db: Queryable,
  input: ReportInput,
  reporterType: 'internal' | 'external',
): Promise<ReportResult> {
  return withTx(db, async (c) => {
    await c.query(`select pg_advisory_xact_lock(hashtext($1))`, [`report:${input.roomId}:${input.category}`]);
    const open = await c.query<{ id: string }>(
      `select id from tickets where room_id = $1 and category = $2 and status <> all($3::text[])
        order by created_at limit 1`,
      [input.roomId, input.category, CLOSED_STATUSES],
    );
    const existing = open.rows[0]?.id;
    // A later "urgent" report raises the open ticket; it never lowers it.
    if (existing && input.urgency === 'urgent') {
      await c.query(`update tickets set urgency = 'urgent', updated_at = now() where id = $1`, [existing]);
    }
    const ticketId = existing
      ? String(existing)
      : (
          await createTicketFromReport(c, {
            reporterLineId: input.reporterLineId,
            roomId: input.roomId,
            sessionId: input.sessionId,
            category: input.category,
            urgency: input.urgency,
            reporterType,
          })
        ).ticketId;
    await c.query(
      `insert into ticket_notes (ticket_id, reporter_line_id, text, line_message_id) values ($1, $2, $3, $4)
       on conflict (line_message_id) where line_message_id is not null do nothing`,
      [ticketId, input.reporterLineId, input.description.trim().slice(0, 500), input.lineMessageId ?? null],
    );
    return existing ? { kind: 'DUPLICATE', ticketId } : { kind: 'TICKET', ticketId };
  });
}
