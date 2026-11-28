import { createHash, randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { withTx } from '../assign/engine.js';
import type { Queryable } from '../events/writeEvent.js';

const LINK_CODE_DAYS = 7;

const hashCode = (code: string): string => createHash('sha256').update(code).digest('hex');

type Target = { column: 'staff_id' | 'presenter_id'; id: string };

// Only the newest link works: issuing one revokes the same person's earlier unused
// links, so a link sent to the wrong person can be cancelled by issuing a new one.
async function issue(db: Queryable, target: Target, now: Date): Promise<string> {
  const code = randomBytes(24).toString('base64url');
  const expires = new Date(now.getTime() + LINK_CODE_DAYS * 86400_000);
  await db.query(`update staff_link_codes set used_at = $2 where ${target.column} = $1 and used_at is null`, [
    target.id,
    now,
  ]);
  await db.query(
    `insert into staff_link_codes (code_hash, ${target.column}, created_at, expires_at) values ($1, $2, $3, $4)`,
    [hashCode(code), target.id, now, expires],
  );
  return code;
}

// One-time link for a staff member to bind their LINE account. Valid for 7 days.
export function createLinkCode(db: Queryable, staffId: string, now: Date): Promise<string> {
  return issue(db, { column: 'staff_id', id: staffId }, now);
}

// One-time link for an external presenter. Linking also approves them.
export function createPresenterLinkCode(db: Queryable, presenterId: string, now: Date): Promise<string> {
  return issue(db, { column: 'presenter_id', id: presenterId }, now);
}

export type LinkResult = 'LINKED' | 'PRESENTER_LINKED' | 'UNKNOWN' | 'EXPIRED' | 'USED' | 'LINE_ID_TAKEN';

// Binds lineUserId to the code's staff member or presenter, once. A LINE account
// belongs to one person only: never overwrites another staff member's or
// presenter's LINE account.
export async function consumeLinkCode(db: Pool, code: string, lineUserId: string, now: Date): Promise<LinkResult> {
  return withTx(db, async (c) => {
    const row = (
      await c.query(
        `select staff_id, presenter_id, expires_at, used_at from staff_link_codes where code_hash = $1 for update`,
        [hashCode(code)],
      )
    ).rows[0];
    if (!row) return 'UNKNOWN';
    if (row.used_at) return 'USED';
    if (row.expires_at.getTime() <= now.getTime()) return 'EXPIRED';

    const isStaff = row.staff_id !== null;
    const target: Target = isStaff ? { column: 'staff_id', id: row.staff_id } : { column: 'presenter_id', id: row.presenter_id };
    const taken = await c.query(
      `select 1 from staff where line_user_id = $1 and ($2::boolean is false or id <> $3::uuid)
       union all
       select 1 from external_presenters where line_user_id = $1 and ($2::boolean is true or id <> $3::uuid)`,
      [lineUserId, isStaff, target.id],
    );
    if (taken.rowCount) return 'LINE_ID_TAKEN';

    if (isStaff) {
      await c.query(`update staff set line_user_id = $2, line_blocked_at = null where id = $1`, [target.id, lineUserId]);
    } else {
      // Linking approves a pending presenter; a suspended one stays suspended.
      await c.query(
        `update external_presenters set line_user_id = $2,
                status = case when status = 'PENDING' then 'APPROVED' else status end
          where id = $1`,
        [
          target.id,
          lineUserId,
        ],
      );
    }
    await c.query(`update staff_link_codes set used_at = $2 where ${target.column} = $1 and used_at is null`, [
      target.id,
      now,
    ]);
    return isStaff ? 'LINKED' : 'PRESENTER_LINKED';
  });
}
