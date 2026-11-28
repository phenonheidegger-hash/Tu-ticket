import { expect, test } from 'vitest';
import { canReport, type PresenterRow, type SessionRow } from '../../src/presenters/access.js';

const today = new Date('2026-12-01T03:00:00Z'); // 10:00 Bangkok, 1 Dec 2026
const room = { id: 'R1' };
const approved: PresenterRow = { id: 'P1', status: 'APPROVED' };

const ownToday: SessionRow = {
  id: 'S1',
  roomId: 'R1',
  startAt: new Date('2026-12-01T05:00:00Z'), // 12:00 Bangkok, same day
  externalPresenterId: 'P1',
};
const ownTomorrow: SessionRow = { ...ownToday, startAt: new Date('2026-12-02T05:00:00Z') };
const sessionOfOther: SessionRow = { ...ownToday, externalPresenterId: 'P2' };

test('a presenter who is not approved (or unknown) cannot report', () => {
  expect(canReport(null, room, null, today)).toEqual({ ok: false, reason: 'NOT_APPROVED' });
  expect(canReport({ id: 'P1', status: 'PENDING' }, room, ownToday, today)).toEqual({
    ok: false,
    reason: 'NOT_APPROVED',
  });
});

test('a presenter can only report a session that names them, in that room', () => {
  expect(canReport(approved, room, sessionOfOther, today)).toEqual({ ok: false, reason: 'NOT_YOUR_SESSION' });
  expect(canReport(approved, { id: 'R9' }, ownToday, today)).toEqual({ ok: false, reason: 'NOT_YOUR_SESSION' });
});

test('a presenter cannot report on a day without their class', () => {
  expect(canReport(approved, room, ownTomorrow, today)).toEqual({ ok: false, reason: 'WRONG_DATE' });
});

test('a presenter can report their own room on the day of their class', () => {
  expect(canReport(approved, room, ownToday, today)).toEqual({ ok: true });
});
