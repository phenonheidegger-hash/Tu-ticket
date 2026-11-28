import { waitUntil } from '@vercel/functions';
import { getDeps, requiredEnv } from './deps.js';
import { createLiffHandlers } from './liff.js';

let cached: ReturnType<typeof createLiffHandlers> | undefined;

// Built on first use, so `next build` works without the secrets being present.
export function getLiff(): ReturnType<typeof createLiffHandlers> {
  if (cached) return cached;
  cached = createLiffHandlers({
    getDeps,
    channelId: requiredEnv('LINE_LOGIN_CHANNEL_ID'),
    baseUrl: requiredEnv('APP_BASE_URL'),
    defer: waitUntil,
  });
  return cached;
}
