import { expect, test } from 'vitest';
import { filterRooms, validateForm } from '../../src/liff/form.js';

const rooms = Array.from({ length: 30 }, (_, i) => ({ id: `id${i}`, code: `LAW-${200 + i}` }));

test('room search ignores case and the dash', () => {
  expect(filterRooms(rooms, 'law205').map((r) => r.code)).toEqual(['LAW-205']);
  expect(filterRooms(rooms, 'Law-21').map((r) => r.code)).toContain('LAW-210');
});

test('an empty search shows the first 20 rooms; results are capped at 20', () => {
  expect(filterRooms(rooms, '')).toHaveLength(20);
  expect(filterRooms(rooms, 'law')).toHaveLength(20);
  expect(filterRooms(rooms, '  ')).toHaveLength(20);
});

test('validateForm reports the first problem in Thai', () => {
  expect(validateForm({ roomId: null, category: 'internet', description: 'x' })).toBe('กรุณาเลือกห้อง');
  expect(validateForm({ roomId: 'r', category: null, description: 'x' })).toBe('กรุณาเลือกหมวดปัญหา');
  expect(validateForm({ roomId: 'r', category: 'internet', description: '   ' })).toBe('กรุณาพิมพ์อาการ');
  expect(validateForm({ roomId: 'r', category: 'internet', description: 'ก'.repeat(501) })).toBe('อาการยาวเกิน 500 ตัวอักษร');
  expect(validateForm({ roomId: 'r', category: 'internet', description: 'ก'.repeat(500) })).toBeNull();
});
