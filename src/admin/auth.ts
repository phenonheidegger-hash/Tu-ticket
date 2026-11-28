import type { FastifyReply, FastifyRequest } from 'fastify';

export type AdminRole = 'admin' | 'shift_supervisor' | 'coordinator' | 'staff';

export interface AdminUser {
  id: string;
  name: string;
  role: AdminRole;
}

declare module 'fastify' {
  interface FastifyRequest {
    adminUser?: AdminUser | null;
  }
}

// Fails closed: no user means 401, a user without one of the roles means 403.
// Where the admin sign-in comes from is not decided yet (see the ledger), so the
// app is built with a resolveUser that the deployment must supply.
export function requireRole(...roles: AdminRole[]) {
  return async function guard(req: FastifyRequest, reply: FastifyReply): Promise<void> {
    if (!req.adminUser) {
      reply.code(401).send({ error: 'unauthenticated' });
      return;
    }
    if (!roles.includes(req.adminUser.role)) {
      reply.code(403).send({ error: 'forbidden' });
    }
  };
}
