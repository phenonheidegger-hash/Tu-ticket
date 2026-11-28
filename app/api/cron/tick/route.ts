import { getDeps } from '../../../../src/http/deps.js';
import { createCronHandler } from '../../../../src/http/cronTick.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const handler = createCronHandler({
  getDeps,
  cronSecret: process.env.CRON_SECRET ?? '',
});

export function POST(req: Request): Promise<Response> {
  return handler(req);
}
