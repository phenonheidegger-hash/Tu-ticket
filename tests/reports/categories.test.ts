import { expect, test } from 'vitest';
import { categoryLabel, matchCategory, type Category } from '../../src/reports/categories.js';

const cats: Category[] = [
  { code: 'computer', label: 'คอมพิวเตอร์', bring: [], sortOrder: 1, active: true },
  { code: 'internet', label: 'internet', bring: [], sortOrder: 3, active: true },
  { code: 'old', label: 'เก่า', bring: [], sortOrder: 9, active: false },
];

test('matchCategory matches code or label case-insensitively and ignores inactive categories', () => {
  expect(matchCategory(cats, 'Internet')).toBe('internet');
  expect(matchCategory(cats, 'คอมพิวเตอร์')).toBe('computer');
  expect(matchCategory(cats, 'COMPUTER')).toBe('computer');
  expect(matchCategory(cats, 'MIC')).toBeNull();
  expect(matchCategory(cats, 'old')).toBeNull();
  expect(matchCategory(cats, 'เก่า')).toBeNull();
});

test('categoryLabel falls back to the raw code', () => {
  expect(categoryLabel(cats, 'computer')).toBe('คอมพิวเตอร์');
  expect(categoryLabel(cats, 'MIC')).toBe('MIC');
});
