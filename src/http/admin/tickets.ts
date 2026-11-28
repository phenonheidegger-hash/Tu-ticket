import { writeAudit } from '../../admin/audit.js';
import { overrideAssign } from '../../assign/engine.js';
import { pushAssignment } from '../../line/dispatcher.js';
import { fail, guard, isUuid, json, MANAGERS, readJson, type AdminCtx } from './context.js';

export function ticketHandlers(ctx: AdminCtx) {
  return {
    // A supervisor or coordinator gives the ticket to a named staff member; the card
    // is pushed after the change commits. Errors are answered in Thai and never echo
    // database messages (round-0 deferred minor 15).
    async override(req: Request, ticketId: string): Promise<Response> {
      const user = await guard(ctx, req, MANAGERS);
      if (user instanceof Response) return user;
      if (!isUuid(ticketId)) return fail(404, 'ไม่พบงาน');
      const b = await readJson<{ staffId?: string }>(req);
      const deps = ctx.getDeps();
      const target = isUuid(b?.staffId)
        ? await deps.db.query(`select 1 from staff where id = $1 and status = 'ACTIVE'`, [b!.staffId])
        : { rowCount: 0 };
      if (!target.rowCount) return fail(409, 'ไม่พบเจ้าหน้าที่ที่เลือก หรือเจ้าหน้าที่ถูกระงับ');

      let assignmentId: string;
      try {
        assignmentId = (await overrideAssign(deps.db, ticketId, b!.staffId!, user.id)).id;
      } catch {
        return fail(409, 'สถานะงานตอนนี้มอบหมายใหม่ไม่ได้');
      }
      await writeAudit(deps.db, {
        actor: user.id,
        action: 'ticket.override',
        target: `ticket:${ticketId}`,
        payload: { staffId: b!.staffId, assignmentId },
      });
      await pushAssignment(deps, assignmentId);
      return json({ assignmentId });
    },
  };
}
