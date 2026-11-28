import { categoryHandlers } from './categories.js';
import type { AdminCtx } from './context.js';
import { importHandler } from './importSchedule.js';
import { meHandlers } from './me.js';
import { presenterHandlers } from './presenters.js';
import { roomHandlers } from './rooms.js';
import { shiftHandlers } from './shifts.js';
import { staffHandlers } from './staff.js';
import { ticketHandlers } from './tickets.js';

export type { AdminCtx } from './context.js';

// All admin API handlers, each `(req[, id]) => Promise<Response>`. Every handler
// checks the session and role itself (fail closed), and every write is audited.
export function createAdminHandlers(ctx: AdminCtx) {
  return {
    rooms: roomHandlers(ctx),
    staff: staffHandlers(ctx),
    shifts: shiftHandlers(ctx),
    presenters: presenterHandlers(ctx),
    tickets: ticketHandlers(ctx),
    categories: categoryHandlers(ctx),
    importSchedule: importHandler(ctx),
    me: meHandlers(ctx),
  };
}
