import { expect, test } from 'vitest';
import { buildTicketCard, type TicketView } from '../../src/line/flex.js';

const view = (over: Partial<TicketView> = {}): TicketView => ({
  roomLabel: 'LAW 205',
  categoryLabel: 'internet',
  description: 'เน็ตหลุดทั้งห้อง',
  bring: ['สาย LAN', 'เราเตอร์สำรอง'],
  extraNotes: 0,
  urgency: 'normal',
  createdAt: new Date(),
  ...over,
});
const texts = (card: object): string[] => {
  const out: string[] = [];
  JSON.stringify(card, (_k, v) => {
    if (v && typeof v === 'object' && v.type === 'text') out.push(v.text);
    return v;
  });
  return out;
};
const card = buildTicketCard(view(), 'AID1');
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

test('the card shows category, symptom and the bring list', () => {
  const t = texts(card);
  expect(t).toContain('หมวด: internet');
  expect(t).toContain('อาการ: เน็ตหลุดทั้งห้อง');
  expect(t).toContain('สิ่งที่ต้องเตรียม');
  expect(t).toContain('• สาย LAN');
  expect(t).toContain('• เราเตอร์สำรอง');
});

test('the card omits the bring heading when the list is empty', () => {
  expect(texts(buildTicketCard(view({ bring: [] }), 'A'))).not.toContain('สิ่งที่ต้องเตรียม');
});

test('the card notes extra symptoms as (+ อีก 1 รายการ)', () => {
  expect(texts(buildTicketCard(view({ extraNotes: 1 }), 'A'))).toContain('อาการ: เน็ตหลุดทั้งห้อง (+ อีก 1 รายการ)');
});

test('a card without a symptom (an old ticket) leaves the symptom line out', () => {
  expect(texts(buildTicketCard(view({ description: null }), 'A')).some((x) => x.startsWith('อาการ:'))).toBe(false);
});

test('a card stays valid with a 500-character symptom', () => {
  const c = buildTicketCard(view({ description: 'ก'.repeat(500) }), 'A') as { altText: string };
  expect(c.altText.length).toBeLessThanOrEqual(400);
  const unwrapped: string[] = [];
  JSON.stringify(c, (_k, v) => {
    if (v && typeof v === 'object' && v.type === 'text' && String(v.text).length > 20 && v.wrap !== true) unwrapped.push(v.text);
    return v;
  });
  expect(unwrapped).toEqual([]);
});
