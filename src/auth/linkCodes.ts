import { createHash, randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { withTx } from '../assign/engine.js';
import type { Queryable } from '../events/writeEvent.js';

const LINK_CODE_DAYS = 7;

const hashCode = (code: string): string => createHash('sha256').update(code).digest('hex');

// One-time link for a staff member to bind their LINE account. Valid for 7 days.
// Only the newest link works: issuing one revokes that staff member's earlier unused
// links, so a link sent to the wrong person can be cancelled by issuing a new one.
export async function createLinkCode(db: Queryable, staffId: string, now: Date): Promise<string> {
  const code = randomBytes(24).toString('base64url');
  const expires = new Date(now.getTime() + LINK_CODE_DAYS * 86400_000);
  await db.query(`update staff_link_codes set used_at = $2 where staff_id = $1 and used_at is null`, [staffId, now]);
  await db.query(
    `insert into staff_link_codes (code_hash, staff_id, created_at, expires_at) values ($1, $2, $3, $4)`,
    [hashCode(code), staffId, now, expires],
  );
  return code;
}

export type LinkResult = 'LINKED' | 'UNKNOWN' | 'EXPIRED' | 'USED' | 'LINE_ID_TAKEN';

// Binds lineUserId to the code's staff member, once. Never overwrites another
// staff member's LINE account.
export async function consumeLinkCode(db: Pool, code: string, lineUserId: string, now: Date): Promise<LinkResult> {
  return withTx(db, async (c) => {
    const row = (
      await c.query(
        `select staff_id, expires_at, used_at from staff_link_codes where code_hash = $1 for update`,
        [hashCode(code)],
      )
    ).rows[0];
    if (!row) return 'UNKNOWN';
    if (row.used_at) return 'USED';
    if (row.expires_at.getTime() <= now.getTime()) return 'EXPIRED';

    const taken = await c.query(`select 1 from staff where line_user_id = $1 and id <> $2`, [
      lineUserId,
      row.staff_id,
    ]);
    if (taken.rowCount) return 'LINE_ID_TAKEN';

    await c.query(`update staff set line_user_id = $2, line_blocked_at = null where id = $1`, [
      row.staff_id,
      lineUserId,
    ]);
    await c.query(`update staff_link_codes set used_at = $2 where staff_id = $1 and used_at is null`, [
      row.staff_id,
      now,
    ]);
    return 'LINKED';
  });
}
