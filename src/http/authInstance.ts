import { createAuthHandlers } from './auth.js';
import { getDeps, requiredEnv } from './deps.js';

let cached: ReturnType<typeof createAuthHandlers> | undefined;

// Built on first use, so `next build` works without the secrets being present.
export function getAuth(): ReturnType<typeof createAuthHandlers> {
  if (cached) return cached;
  const baseUrl = requiredEnv('APP_BASE_URL');
  cached = createAuthHandlers({
    getDb: () => getDeps().db,
    sessionSecret: requiredEnv('SESSION_SECRET'),
    baseUrl,
    login: {
      channelId: requiredEnv('LINE_LOGIN_CHANNEL_ID'),
      channelSecret: requiredEnv('LINE_LOGIN_CHANNEL_SECRET'),
      redirectUri: `${baseUrl}/auth/line/callback`,
    },
  });
  return cached;
}
