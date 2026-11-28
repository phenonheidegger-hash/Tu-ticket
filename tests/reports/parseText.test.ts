import { expect, test } from 'vitest';
import { parseReportText } from '../../src/reports/parseText.js';
import type { Category } from '../../src/reports/categories.js';

const cats: Category[] = [
  { code: 'computer', label: 'คอมพิวเตอร์', bring: [], sortOrder: 1, active: true },
  { code: 'internet', label: 'internet', bring: [], sortOrder: 3, active: true },
  { code: 'other', label: 'อื่น ๆ', bring: [], sortOrder: 4, active: true },
];

test('a category word after the room code becomes the category; the rest is the symptom', () => {
  expect(parseReportText('แจ้ง LAW-205 internet เน็ตหลุดทั้งห้อง', cats)).toEqual({
    roomCode: 'LAW-205',
    category: 'internet',
    description: 'เน็ตหลุดทั้งห้อง',
    urgent: false,
  });
});

test('no category word means อื่น ๆ with the whole text as the symptom; ด่วน at the end is urgent', () => {
  expect(parseReportText('แจ้ง LAW-205 MIC เสียง ด่วน', cats)).toEqual({
    roomCode: 'LAW-205',
    category: 'other',
    description: 'MIC เสียง',
    urgent: true,
  });
});

test('the old one-word form still works: the word is the symptom', () => {
  expect(parseReportText('แจ้ง LAW-205 MIC', cats)).toMatchObject({ category: 'other', description: 'MIC' });
});

test('a category with no symptom uses the category label as the symptom', () => {
  expect(parseReportText('แจ้ง LAW-205 internet', cats)).toMatchObject({ category: 'internet', description: 'internet' });
  expect(parseReportText('แจ้ง LAW-205 คอมพิวเตอร์ ด่วน', cats)).toMatchObject({
    category: 'computer',
    description: 'คอมพิวเตอร์',
    urgent: true,
  });
});

test('text that is not a report, or has no room, is null', () => {
  expect(parseReportText('สวัสดี', cats)).toBeNull();
  expect(parseReportText('แจ้ง', cats)).toBeNull();
  expect(parseReportText('แจ้ง LAW-205', cats)).toBeNull();
});

test('a symptom longer than 500 characters is cut to 500', () => {
  const r = parseReportText(`แจ้ง LAW-205 internet ${'ก'.repeat(600)}`, cats);
  expect(r!.description).toHaveLength(500);
});
