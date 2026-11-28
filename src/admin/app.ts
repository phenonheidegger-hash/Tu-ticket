import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import type { AdminUser } from './auth.js';
import { registerRooms } from './api/rooms.js';
import { registerStaff } from './api/staff.js';
import { registerShifts } from './api/shifts.js';
import { registerPresenters } from './api/presenters.js';
import { registerPhone } from './api/phone.js';
import { registerTickets } from './api/tickets.js';
import { registerAdminPages } from './pages.js';

export interface AdminAppDeps {
  db: Pool;
  resolveUser: (req: FastifyRequest) => Promise<AdminUser | null>;
  // Pushes a new assignment's card (used by ticket override). Optional for tests.
  onAssigned?: (assignmentId: string) => Promise<void>;
}

// Adds the admin routes to an existing Fastify instance (used by the server).
export function mountAdmin(app: FastifyInstance, deps: AdminAppDeps): void {
  app.decorateRequest('adminUser', null);
  app.addHook('onRequest', async (req) => {
    req.adminUser = await deps.resolveUser(req);
  });
  registerRooms(app, deps.db);
  registerStaff(app, deps.db);
  registerShifts(app, deps.db);
  registerPresenters(app, deps.db);
  registerPhone(app, deps.db);
  registerTickets(app, deps.db, { onAssigned: deps.onAssigned });
  registerAdminPages(app, deps.db);
}

export async function buildAdminApp(deps: AdminAppDeps): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  mountAdmin(app, deps);
  return app;
}
