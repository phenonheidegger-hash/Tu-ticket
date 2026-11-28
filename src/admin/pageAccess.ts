import type { AdminRole, AdminUser } from './auth.js';

const MANAGERS: AdminRole[] = ['admin', 'shift_supervisor', 'coordinator'];
const ALL: AdminRole[] = ['admin', 'shift_supervisor', 'coordinator', 'staff'];

// One list drives both the menu and the page guards, so they cannot disagree.
export const PAGES: { href: string; label: string; roles: AdminRole[] }[] = [
  { href: '/admin', label: 'งานที่เปิดอยู่', roles: MANAGERS },
  { href: '/admin/on-duty', label: 'เวรวันนี้', roles: MANAGERS },
  { href: '/admin/calendar', label: 'ปฏิทิน', roles: ALL },
  { href: '/admin/rooms', label: 'ห้อง', roles: MANAGERS },
  { href: '/admin/staff', label: 'เจ้าหน้าที่', roles: ['admin'] },
  { href: '/admin/shifts', label: 'เวร', roles: ['admin', 'shift_supervisor'] },
  { href: '/admin/presenters', label: 'วิทยากร', roles: ['admin', 'coordinator'] },
  { href: '/admin/categories', label: 'หมวดปัญหา', roles: MANAGERS },
  { href: '/admin/import', label: 'นำเข้าตารางเรียน', roles: ['admin'] },
  { href: '/admin/me', label: 'KPI ของฉัน', roles: ALL },
];

export const ROLE_LABEL: Record<AdminRole, string> = {
  admin: 'ผู้ดูแลระบบ',
  shift_supervisor: 'หัวหน้าเวร',
  coordinator: 'ผู้ประสานงาน',
  staff: 'เจ้าหน้าที่',
};

export function navFor(role: AdminRole): { href: string; label: string }[] {
  return PAGES.filter((p) => p.roles.includes(role)).map(({ href, label }) => ({ href, label }));
}

export type PageDecision = 'OK' | 'LOGIN' | 'ME' | 'FORBIDDEN';

// LOGIN: no session. ME: role staff opening the managers' home goes to their KPI.
export function pageAccess(user: AdminUser | null, path: string): PageDecision {
  if (!user) return 'LOGIN';
  const page = PAGES.find((p) => p.href === path);
  if (!page) return 'FORBIDDEN';
  if (path === '/admin' && user.role === 'staff') return 'ME';
  return page.roles.includes(user.role) ? 'OK' : 'FORBIDDEN';
}
