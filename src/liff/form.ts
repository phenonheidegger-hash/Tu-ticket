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
