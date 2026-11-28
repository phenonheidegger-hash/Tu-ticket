import { createIcsHandler } from '../../../src/http/calendar.js';
import { getDeps } from '../../../src/http/deps.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const handler = createIcsHandler({ getDb: () => getDeps().db, feedSecret: process.env.FEED_SECRET ?? '' });

export async function GET(req: Request, ctx: { params: Promise<{ file: string }> }): Promise<Response> {
  const { file } = await ctx.params;
  return handler(req, file);
}
