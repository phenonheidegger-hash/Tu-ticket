import type { Queryable } from '../src/events/writeEvent.js';
import { createLinkCode } from '../src/auth/linkCodes.js';

// Creates the first admin (no LINE account yet) and returns the one-time link they
// open to bind their LINE account through LINE Login.
export async function seedAdmin(db: Queryable, name: string, baseUrl: string, now: Date): Promise<string> {
  const id = (
    await db.query(`insert into staff (name, role, zones) values ($1, 'admin', '{}') returning id`, [name])
  ).rows[0].id as string;
  const code = await createLinkCode(db, String(id), now);
  return `${baseUrl}/link/${code}`;
}
