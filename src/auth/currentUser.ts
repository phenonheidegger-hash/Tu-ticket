import type { AdminRole, AdminUser } from '../admin/auth.js';
import type { Queryable } from '../events/writeEvent.js';
import { readSession, SESSION_COOKIE } from './session.js';

export function cookieValue(req: Request, name: string): string | null {
  const header = req.headers.get('cookie') ?? '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

// Reads the session cookie and reloads the staff member from the database on every
// request, so a role change or suspension takes effect at once.
export async function getCurrentUser(db: Queryable, req: Request, secret: string, now: Date): Promise<AdminUser | null> {
  const token = cookieValue(req, SESSION_COOKIE);
  return token ? userFromSessionToken(db, token, secret, now) : null;
}

// Shared by API requests (cookie header) and server-rendered pages (cookie store).
export async function userFromSessionToken(
  db: Queryable,
  token: string,
  secret: string,
  now: Date,
): Promise<AdminUser | null> {
  const session = await readSession(token, secret, now);
  if (!session) return null;
  const row = (
    await db.query(`select id, name, role, status from staff where id::text = $1`, [session.staffId])
  ).rows[0];
  if (!row || row.status !== 'ACTIVE') return null;
  return { id: String(row.id), name: row.name, role: row.role as AdminRole };
}

export interface GuardOptions {
  db: Queryable;
  secret: string;
  baseUrl: string;
  now?: Date;
  page?: boolean; // pages redirect to login; APIs answer 401
}

const json = (status: number, error: string) =>
  new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json' } });

// Returns the user, or the Response to send instead: 401 (or a redirect to LINE
// Login for pages) without a session, 403 for a role outside `roles`, and 403 for
// any state-changing request whose Origin is not this app (CSRF).
export async function requireUser(req: Request, roles: AdminRole[], opts: GuardOptions): Promise<AdminUser | Response> {
  const user = await getCurrentUser(opts.db, req, opts.secret, opts.now ?? new Date());
  if (!user) {
    if (opts.page) return new Response(null, { status: 302, headers: { location: `${opts.baseUrl}/auth/line/login` } });
    return json(401, 'unauthenticated');
  }
  if (!roles.includes(user.role)) return json(403, 'forbidden');
  const method = req.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    if (req.headers.get('origin') !== new URL(opts.baseUrl).origin) return json(403, 'bad origin');
  }
  return user;
}
