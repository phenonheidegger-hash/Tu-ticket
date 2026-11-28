import type { Queryable } from '../events/writeEvent.js';
import type { ApiLogEntry } from './lineNotifier.js';

// Writes one line_api_log row. Logging must never break message delivery, so a
// failure here is reported to the console and swallowed.
export async function writeApiLog(db: Queryable, e: ApiLogEntry): Promise<void> {
  try {
    await db.query(
      `insert into line_api_log (direction, method, endpoint, status, request_id) values ($1, $2, $3, $4, $5)`,
      [e.direction, e.method, e.endpoint, e.status, e.requestId],
    );
  } catch (err) {
    console.error('line_api_log write failed', err);
  }
}
