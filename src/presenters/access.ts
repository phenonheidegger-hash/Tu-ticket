export interface PresenterRow {
  id: string;
  status: 'PENDING' | 'APPROVED' | 'SUSPENDED';
}

export interface RoomRef {
  id: string;
}

export interface SessionRow {
  id: string;
  roomId: string;
  startAt: Date;
  externalPresenterId: string | null;
}

export type ReportCheck =
  | { ok: true }
  | { ok: false; reason: 'NOT_APPROVED' | 'NOT_YOUR_SESSION' | 'WRONG_DATE' };

// Calendar day in Bangkok, as YYYY-MM-DD, so "same day" matches the school's date.
const bangkokDay = (d: Date): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(d);

// External presenters may report only: an approved account, the session that
// names them, in that room, on the day of that session.
export function canReport(
  presenter: PresenterRow | null,
  room: RoomRef,
  session: SessionRow | null,
  today: Date,
): ReportCheck {
  if (!presenter || presenter.status !== 'APPROVED') {
    return { ok: false, reason: 'NOT_APPROVED' };
  }
  if (!session || session.externalPresenterId !== presenter.id || session.roomId !== room.id) {
    return { ok: false, reason: 'NOT_YOUR_SESSION' };
  }
  if (bangkokDay(session.startAt) !== bangkokDay(today)) {
    return { ok: false, reason: 'WRONG_DATE' };
  }
  return { ok: true };
}
