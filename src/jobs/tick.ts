import type { Queryable } from '../events/writeEvent.js';
import type { LineDeps } from '../line/dispatcher.js';
import { sendMorningSummaries } from './morningSummary.js';
import { sweepStuck } from './worker.js';

const LOG_RETENTION_DAYS = 90;

// Spec section 17: LINE request logs and webhook ids are kept 90 days; so are
// reporter symptom notes (round 2 spec 2).
async function purgeOldLineLogs(db: Queryable, now: Date): Promise<void> {
  const cutoff = new Date(now.getTime() - LOG_RETENTION_DAYS * 86400_000);
  await db.query(`delete from line_api_log where at < $1`, [cutoff]);
  await db.query(`delete from line_webhook_events where received_at < $1`, [cutoff]);
  // Round 2: what reporters typed is personal data, kept 90 days like the logs.
  await db.query(`delete from ticket_notes where created_at < $1`, [cutoff]);
}

// One run of the cron clock (Cloudflare calls it every minute, 07:00–21:00 Bangkok).
// Every step is safe to run twice at once.
export async function runTick(deps: LineDeps, now: Date): Promise<{ stuck: number; summaries: number }> {
  const stuck = await sweepStuck(deps, now);
  const summaries = await sendMorningSummaries(deps, now);
  await purgeOldLineLogs(deps.db, now);
  return { stuck, summaries };
}
