// Pure helpers for the LIFF report form (shared by the page and its tests).

export const MAX_SYMPTOM = 500;
const MAX_ROOM_RESULTS = 20;

export interface RoomOption {
  id: string;
  code: string;
}

const normalise = (s: string) => s.toLowerCase().replace(/[\s-]/g, '');

// Room search: "law205" finds "LAW-205". At most 20 results.
export function filterRooms(rooms: RoomOption[], query: string): RoomOption[] {
  const q = normalise(query);
  return rooms.filter((r) => normalise(r.code).includes(q)).slice(0, MAX_ROOM_RESULTS);
}

export function validateForm(f: { roomId: string | null; category: string | null; description: string }): string | null {
  if (!f.roomId) return 'กรุณาเลือกห้อง';
  if (!f.category) return 'กรุณาเลือกหมวดปัญหา';
  const d = f.description.trim();
  if (!d) return 'กรุณาพิมพ์อาการ';
  if (d.length > MAX_SYMPTOM) return `อาการยาวเกิน ${MAX_SYMPTOM} ตัวอักษร`;
  return null;
}

// LIFF ID tokens expire; ask LINE for a new one when less than a minute is left.
export function isTokenFresh(expSec: number | undefined, nowMs: number): boolean {
  return typeof expSec === 'number' && expSec * 1000 - nowMs > 60_000;
}

export interface Draft {
  roomId: string | null;
  category: string | null;
  description: string;
  urgent: boolean;
}

interface DraftStorage {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

const DRAFT_KEY = 'liff-report-draft';

// Keeps what was typed across a LINE re-login (sessionStorage in the page).
export function saveDraft(storage: DraftStorage, draft: Draft): void {
  storage.setItem(DRAFT_KEY, JSON.stringify(draft));
}

export function takeDraft(storage: DraftStorage): Draft | null {
  const raw = storage.getItem(DRAFT_KEY);
  storage.removeItem(DRAFT_KEY);
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as Draft;
    return typeof d.description === 'string' ? d : null;
  } catch {
    return null;
  }
}
