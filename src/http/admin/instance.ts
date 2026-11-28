import { getDeps, requiredEnv } from '../deps.js';
import { createAdminHandlers } from './index.js';

let cached: ReturnType<typeof createAdminHandlers> | undefined;

// Built on first request, so `next build` works without secrets in the environment.
export function getAdmin(): ReturnType<typeof createAdminHandlers> {
  if (!cached) {
    cached = createAdminHandlers({
      getDeps,
      sessionSecret: requiredEnv('SESSION_SECRET'),
      baseUrl: requiredEnv('APP_BASE_URL'),
    });
  }
  return cached;
}

export type IdCtx = { params: Promise<{ id: string }> };
