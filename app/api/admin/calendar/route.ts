import { createCalendarApi } from '../../../../src/http/calendar.js';
import { getDeps, requiredEnv } from '../../../../src/http/deps.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

let handler: ((req: Request) => Promise<Response>) | undefined;

export function GET(req: Request): Promise<Response> {
  handler ??= createCalendarApi({
    getDeps,
    sessionSecret: requiredEnv('SESSION_SECRET'),
    baseUrl: requiredEnv('APP_BASE_URL'),
  });
  return handler(req);
}
