import type { LineDeps } from '../line/dispatcher.js';
import { runTick } from '../jobs/tick.js';
import { safeEqual } from './secrets.js';

// POST /api/cron/tick, called every minute by the Cloudflare Worker. Anything
// without the right x-cron-secret gets 404, so the endpoint does not reveal itself.
export function createCronHandler(opts: {
  getDeps: () => LineDeps;
  cronSecret: string;
  now?: () => Date;
}): (req: Request) => Promise<Response> {
  return async (req) => {
    if (!safeEqual(req.headers.get('x-cron-secret') ?? '', opts.cronSecret)) {
      return new Response('not found', { status: 404 });
    }
    const now = opts.now ? opts.now() : new Date();
    const result = await runTick(opts.getDeps(), now);
    return Response.json(result);
  };
}
