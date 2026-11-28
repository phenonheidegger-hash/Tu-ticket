import { waitUntil } from '@vercel/functions';
import { getDeps } from '../../../../src/http/deps.js';
import { createWebhookHandler } from '../../../../src/http/webhook.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const handler = createWebhookHandler({
  getDeps,
  channelSecret: process.env.LINE_CHANNEL_SECRET ?? '',
  defer: waitUntil,
});

export function POST(req: Request): Promise<Response> {
  return handler(req);
}
