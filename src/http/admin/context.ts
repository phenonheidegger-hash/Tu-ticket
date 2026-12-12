import type { Pool } from 'pg';
import type { AdminRole, AdminUser } from '../../admin/auth.js';
import { requireUser } from '../../auth/currentUser.js';
import type { LineDeps } from '../../line/dispatcher.js';

export interface AdminCtx {
  getDeps: () => LineDeps & { db: Pool };
  sessionSecret: string;
  baseUrl: string;
  now?: () => Date;
}

export const ALL_ROLES: AdminRole[] = ['admin', 'shift_supervisor', 'coordinator', 'staff', 'booker'];
export const MANAGERS: AdminRole[] = ['admin', 'shift_supervisor', 'coordinator'];

export const clock = (ctx: AdminCtx) => (ctx.now ? ctx.now() : new Date());

export function guard(ctx: AdminCtx, req: Request, roles: AdminRole[]): Promise<AdminUser | Response> {
  return requireUser(req, roles, {
    db: ctx.getDeps().db,
    secret: ctx.sessionSecret,
    baseUrl: ctx.baseUrl,
    now: clock(ctx),
  });
}

export const json = (body: unknown, status = 200) => Response.json(body, { status });
export const fail = (status: number, error: string) => json({ error }, status);

export async function readJson<T>(req: Request): Promise<T | null> {
  try {
    return (await req.json()) as T;
  } catch {
    return null;
  }
}

export const isUuid = (s: unknown): s is string =>
  typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

// Builds "set a = $2, b = $3" from the allowed fields present in `input`.
export function patchSet(
  input: Record<string, unknown>,
  columns: Record<string, string>,
): { sql: string; values: unknown[] } | null {
  const parts: string[] = [];
  const values: unknown[] = [];
  for (const [field, column] of Object.entries(columns)) {
    if (field in input) {
      values.push(input[field]);
      parts.push(`${column} = $${values.length + 1}`);
    }
  }
  return parts.length ? { sql: parts.join(', '), values } : null;
}
