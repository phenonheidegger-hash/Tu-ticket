import { expect, test } from 'vitest';
import { feedTokenFor, verifyFeedToken } from '../../src/calendar/token.js';
import { buildIcs } from '../../src/calendar/ics.js';

// The feed route itself is tested in tests/http/calendar.test.ts.
const secret = 'feed-secret-for-tests';
const staffA = '11111111-1111-1111-1111-111111111111';

test('a feed token verifies only for the same staff id and secret', () => {
  const token = feedTokenFor(staffA, secret);
  expect(verifyFeedToken(staffA, token, secret)).toBe(true);
  expect(verifyFeedToken(staffA, 'wrong', secret)).toBe(false);
  expect(verifyFeedToken('other-staff', token, secret)).toBe(false);
  expect(verifyFeedToken(staffA, token, 'other-secret')).toBe(false);
});

test('buildIcs writes VEVENT blocks with UTC times, the summary and the location', () => {
  const ics = buildIcs([
    {
      uid: 's1',
      start: new Date('2026-12-01T03:00:00Z'),
      end: new Date('2026-12-01T04:00:00Z'),
      summary: 'ห้อง 201 ป.โท',
      location: 'ห้อง 201',
    },
  ]);
  expect(ics).toContain('BEGIN:VCALENDAR');
  expect(ics).toContain('BEGIN:VEVENT');
  expect(ics).toContain('UID:s1');
  expect(ics).toContain('DTSTART:20261201T030000Z');
  expect(ics).toContain('DTEND:20261201T040000Z');
  expect(ics).toContain('SUMMARY:ห้อง 201 ป.โท');
  expect(ics).toContain('LOCATION:ห้อง 201');
  expect(ics).toContain('END:VCALENDAR');
});

test('buildIcs escapes commas and semicolons in text', () => {
  const ics = buildIcs([
    { uid: 's2', start: new Date('2026-12-01T03:00:00Z'), end: new Date('2026-12-01T04:00:00Z'), summary: 'A, B; C', location: 'x' },
  ]);
  expect(ics).toContain('SUMMARY:A\\, B\\; C');
});
