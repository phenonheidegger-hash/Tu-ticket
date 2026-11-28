import { expect, test } from 'vitest';
import { buildTicketCard } from '../../src/line/flex.js';

const card = buildTicketCard(
  { roomLabel: 'LAW 205', category: 'MIC', urgency: 'normal', createdAt: new Date() },
  'AID1',
);
const data: string[] = [];
JSON.stringify(card, (_k, v) => {
  if (v && typeof v === 'object' && v.type === 'postback') data.push(v.data);
  return v;
});

test('the card offers accept and two decline reasons, each carrying the assignment id (review fix 7)', () => {
  expect(data).toContain('action=ACCEPT&aid=AID1');
  expect(data).toContain('action=DECLINE&aid=AID1&reason=UNAVAILABLE_OTHER_ROOM');
  expect(data).toContain('action=DECLINE&aid=AID1&reason=UNAVAILABLE_OTHER');
});
