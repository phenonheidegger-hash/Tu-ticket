import { categoryLabel, matchCategory, OTHER_CATEGORY, type Category } from './categories.js';

export const MAX_SYMPTOM = 500;

export interface ParsedReport {
  roomCode: string;
  category: string;
  description: string;
  urgent: boolean;
}

// The chat fallback: แจ้ง <room code> [category] <symptom…> [ด่วน].
// A first word that names a category picks it; otherwise the report goes under
// "other" and every word is the symptom. With no symptom, the category's name is used.
export function parseReportText(body: string, categories: Category[]): ParsedReport | null {
  const words = body.trim().split(/\s+/);
  if (words[0] !== 'แจ้ง' || words.length < 3) return null;
  const roomCode = words[1];
  let rest = words.slice(2);
  const urgent = rest[rest.length - 1] === 'ด่วน';
  if (urgent) rest = rest.slice(0, -1);
  if (rest.length === 0) return null;

  const matched = matchCategory(categories, rest[0]);
  const category = matched ?? OTHER_CATEGORY;
  const symptomWords = matched ? rest.slice(1) : rest;
  const description = (symptomWords.join(' ') || categoryLabel(categories, category)).slice(0, MAX_SYMPTOM);
  return { roomCode, category, description, urgent };
}
