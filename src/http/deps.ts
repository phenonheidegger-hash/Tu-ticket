import { Pool } from 'pg';
import type { LineDeps } from '../line/dispatcher.js';
import { createLineClient, createLineNotifier } from '../line/lineNotifier.js';
import { writeApiLog } from '../line/apiLog.js';

export function requiredEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`missing environment variable ${name}`);
  return v;
}

let cached: (LineDeps & { db: Pool }) | undefined;

// One pool and one LINE client per serverless instance. Neon's pooled connection
// string is expected in DATABASE_URL; each instance keeps at most 3 connections.
export function getDeps(): LineDeps & { db: Pool } {
  if (cached) return cached;
  const db = new Pool({ connectionString: requiredEnv('DATABASE_URL'), max: 3 });
  const notifier = createLineNotifier(createLineClient(requiredEnv('LINE_CHANNEL_ACCESS_TOKEN')), {
    log: (e) => writeApiLog(db, e),
  });
  cached = { db, notifier, baseUrl: process.env.APP_BASE_URL };
  return cached;
}
