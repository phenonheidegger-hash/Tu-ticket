import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { requireRole } from '../auth.js';
import { overrideAssign } from '../../assign/engine.js';

export interface TicketRouteDeps {
  // Pushes the new assignment's card after the override commits.
  onAssigned?: (assignmentId: string) => Promise<void>;
}

export function registerTickets(app: FastifyInstance, db: Pool, deps: TicketRouteDeps): void {
  app.post<{ Params: { id: string }; Body: { staffId: string } }>(
    '/api/tickets/:id/override',
    { preHandler: requireRole('shift_supervisor', 'coordinator', 'admin') },
    async (req, reply) => {
      try {
        const a = await overrideAssign(db, req.params.id, req.body.staffId, req.adminUser!.id);
        if (deps.onAssigned) await deps.onAssigned(a.id);
        return { assignmentId: a.id };
      } catch (err) {
        // Wrong ticket state (or unknown ticket) is a conflict, not a server fault.
        reply.code(409);
        return { error: (err as Error).message };
      }
    },
  );
}
