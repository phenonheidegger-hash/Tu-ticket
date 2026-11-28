import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import type { AdminUser } from './auth.js';
import { registerRooms } from './api/rooms.js';
import { registerStaff } from './api/staff.js';
import { registerShifts } from './api/shifts.js';
import { registerPresenters } from './api/presenters.js';

export interface AdminAppDeps {
  db: Pool;
  resolveUser: (req: FastifyRequest) => Promise<AdminUser | null>;
}

export async function buildAdminApp(deps: AdminAppDeps): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorateRequest('adminUser', null);
  app.addHook('onRequest', async (req) => {
    req.adminUser = await deps.resolveUser(req);
  });

  registerRooms(app, deps.db);
  registerStaff(app, deps.db);
  registerShifts(app, deps.db);
  registerPresenters(app, deps.db);
  return app;
}
