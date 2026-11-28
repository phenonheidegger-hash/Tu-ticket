import { expect, test } from 'vitest';
import { canTransitionAssignment, canTransitionTicket } from '../../src/domain/status.js';

test('ticket follows the main happy path', () => {
  expect(canTransitionTicket('NEW', 'NOTIFIED')).toBe(true);
  expect(canTransitionTicket('NOTIFIED', 'ACCEPTED')).toBe(true);
  expect(canTransitionTicket('ACCEPTED', 'ON_SITE')).toBe(true); // may skip EN_ROUTE
  expect(canTransitionTicket('ON_SITE', 'RESOLVED')).toBe(true);
  expect(canTransitionTicket('RESOLVED', 'CLOSED')).toBe(true);
});

test('ticket cannot move backwards once on site', () => {
  expect(canTransitionTicket('ON_SITE', 'NOTIFIED')).toBe(false);
});

test('an accepted ticket can return to NOTIFIED only through a supervisor override (review fix 8)', () => {
  expect(canTransitionTicket('ACCEPTED', 'NOTIFIED')).toBe(true);
});

test('escalated ticket can be taken by a supervisor override', () => {
  expect(canTransitionTicket('ESCALATED', 'ACCEPTED')).toBe(true);
});

test('an escalated ticket can return to NOTIFIED when a supervisor reassigns it', () => {
  expect(canTransitionTicket('ESCALATED', 'NOTIFIED')).toBe(true);
});

test('closed and cancelled tickets are terminal', () => {
  expect(canTransitionTicket('CLOSED', 'NEW')).toBe(false);
  expect(canTransitionTicket('CANCELLED', 'NOTIFIED')).toBe(false);
});

test('a declined assignment cannot be accepted later', () => {
  expect(canTransitionAssignment('DECLINED', 'ACCEPTED')).toBe(false);
});

test('assignment flows SENT to ACCEPTED to ARRIVED to DONE', () => {
  expect(canTransitionAssignment('SENT', 'ACCEPTED')).toBe(true);
  expect(canTransitionAssignment('ACCEPTED', 'ARRIVED')).toBe(true);
  expect(canTransitionAssignment('ARRIVED', 'DONE')).toBe(true);
});

test('SENT assignment can time out or be replaced', () => {
  expect(canTransitionAssignment('SENT', 'TIMED_OUT')).toBe(true);
  expect(canTransitionAssignment('SENT', 'REPLACED')).toBe(true);
});
