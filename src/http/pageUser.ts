import { cookies } from 'next/headers.js';
import { redirect } from 'next/navigation.js';
import type { AdminUser } from '../admin/auth.js';
import { pageAccess } from '../admin/pageAccess.js';
import { userFromSessionToken } from '../auth/currentUser.js';
import { SESSION_COOKIE } from '../auth/session.js';
import { getDeps, requiredEnv } from './deps.js';

export async function getPageUser(): Promise<AdminUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return userFromSessionToken(getDeps().db, token, requiredEnv('SESSION_SECRET'), new Date());
}

// Top of every admin page: redirects to LINE Login without a session, sends role
// staff from the managers' home to /admin/me, and reports a missing permission.
export async function requirePage(path: string): Promise<{ user: AdminUser; forbidden: boolean }> {
  const user = await getPageUser();
  const decision = pageAccess(user, path);
  if (decision === 'LOGIN') redirect('/auth/line/login');
  if (decision === 'ME') redirect('/admin/me');
  return { user: user!, forbidden: decision === 'FORBIDDEN' };
}

const fmt = new Intl.DateTimeFormat('th-TH', {
  timeZone: 'Asia/Bangkok',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
export const bkkTime = (d: Date | string) => fmt.format(new Date(d));
