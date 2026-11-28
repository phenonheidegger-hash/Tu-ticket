// Thai labels shown in the admin web.
export const TICKET_STATUS: Record<string, string> = {
  NEW: 'ใหม่',
  NOTIFIED: 'รอรับงาน',
  ACCEPTED: 'รับงานแล้ว',
  EN_ROUTE: 'กำลังไป',
  ON_SITE: 'อยู่หน้างาน',
  RESOLVED: 'แก้ไขแล้ว',
  CLOSED: 'ปิดแล้ว',
  ESCALATED: 'ยกระดับ — ยังไม่มีคนรับ',
  CANCELLED: 'ยกเลิก',
};

export const ASSIGNMENT_STATUS: Record<string, string> = {
  SENT: 'ส่งการ์ดแล้ว',
  ACCEPTED: 'รับงาน',
  ARRIVED: 'ถึงห้องแล้ว',
};
