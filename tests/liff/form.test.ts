import { expect, test } from 'vitest';
import { filterRooms, isTokenFresh, saveDraft, takeDraft, validateForm } from '../../src/liff/form.js';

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

test('a token is fresh only with more than a minute left', () => {
  const now = 1_800_000_000_000;
  expect(isTokenFresh(now / 1000 + 600, now)).toBe(true);
  expect(isTokenFresh(now / 1000 + 30, now)).toBe(false);
  expect(isTokenFresh(now / 1000 - 1, now)).toBe(false);
  expect(isTokenFresh(undefined, now)).toBe(false);
});

test('a draft survives a re-login once and is then cleared', () => {
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  const draft = { roomId: 'r1', category: 'internet', description: 'เน็ตหลุด', urgent: true };
  saveDraft(storage, draft);
  expect(takeDraft(storage)).toEqual(draft);
  expect(takeDraft(storage)).toBeNull();
  store.set('liff-report-draft', 'not json');
  expect(takeDraft(storage)).toBeNull();
});
