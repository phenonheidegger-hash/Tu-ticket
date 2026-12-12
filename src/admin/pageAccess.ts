import type { AdminRole, AdminUser } from './auth.js';

const MANAGERS: AdminRole[] = ['admin', 'shift_supervisor', 'coordinator'];
const ALL: AdminRole[] = ['admin', 'shift_supervisor', 'coordinator', 'staff', 'booker'];

// One list drives both the menu and the page guards, so they cannot disagree.
export const PAGES: { href: string; label: string; roles: AdminRole[] }[] = [
  { href: '/admin/calendar', label: 'ปฏิทิน', roles: ALL },
  { href: '/admin', label: 'งานที่เปิดอยู่', roles: MANAGERS },
  { href: '/admin/on-duty', label: 'เวรวันนี้', roles: MANAGERS },
  { href: '/admin/rooms', label: 'ห้อง', roles: MANAGERS },
  { href: '/admin/staff', label: 'เจ้าหน้าที่', roles: ['admin'] },
  { href: '/admin/shifts', label: 'เวร', roles: ['admin', 'shift_supervisor'] },
  { href: '/admin/presenters', label: 'วิทยากร', roles: ['admin', 'coordinator'] },
  { href: '/admin/categories', label: 'หมวดปัญหา', roles: MANAGERS },
  { href: '/admin/import', label: 'นำเข้าตารางเรียน', roles: ['admin', 'booker'] },
  { href: '/admin/me', label: 'ข้อมูลของฉัน', roles: ALL },
];

export const ROLE_LABEL: Record<AdminRole, string> = {
  admin: 'ผู้ดูแลระบบ',
  shift_supervisor: 'หัวหน้าเวร',
  coordinator: 'ผู้ประสานงาน',
  staff: 'เจ้าหน้าที่',
  booker: 'ผู้จองห้อง',
};

export function navFor(role: AdminRole): { href: string; label: string }[] {
  return PAGES.filter((p) => p.roles.includes(role)).map(({ href, label }) => ({ href, label }));
}

export type PageDecision = 'OK' | 'LOGIN' | 'ME' | 'FORBIDDEN';

// LOGIN: no session. ME: someone who is not a manager opening the managers' home goes to their own page.
export function pageAccess(user: AdminUser | null, path: string): PageDecision {
  if (!user) return 'LOGIN';
  const page = PAGES.find((p) => p.href === path);
  if (!page) return 'FORBIDDEN';
  if (path === '/admin' && !page.roles.includes(user.role)) return 'ME';
  return page.roles.includes(user.role) ? 'OK' : 'FORBIDDEN';
}
