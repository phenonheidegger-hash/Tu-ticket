import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { consumeLinkCode, createLinkCode } from '../../src/auth/linkCodes.js';

let pool: Pool;
let stop: () => Promise<void>;
let staffA: string;
let staffB: string;
const t0 = new Date('2026-12-01T02:00:00Z');

beforeAll(async () => {
  ({ pool, stop } = await startTestDb());
});
afterAll(async () => {
  await stop();
});
beforeEach(async () => {
  await pool.query('truncate staff_link_codes, staff restart identity cascade');
  staffA = (await pool.query(`insert into staff (name) values ('A') returning id`)).rows[0].id;
  staffB = (await pool.query(`insert into staff (name, line_user_id) values ('B', 'U_b_old') returning id`)).rows[0].id;
});

const lineIdOf = async (id: string) =>
  (await pool.query('select line_user_id from staff where id = $1', [id])).rows[0].line_user_id;

test('a fresh code links the LINE account once (Review Focus 3)', async () => {
  const code = await createLinkCode(pool, staffA, t0);
  expect(code).toMatch(/^[A-Za-z0-9_-]{32}$/);
  expect(await consumeLinkCode(pool, code, 'U_new', t0)).toBe('LINKED');
  expect(await lineIdOf(staffA)).toBe('U_new');
  expect(await consumeLinkCode(pool, code, 'U_new', t0)).toBe('USED');
});

test('a LINE account already linked to someone else is refused and nothing is overwritten', async () => {
  await consumeLinkCode(pool, await createLinkCode(pool, staffA, t0), 'U_new', t0);
  expect(await consumeLinkCode(pool, await createLinkCode(pool, staffB, t0), 'U_new', t0)).toBe('LINE_ID_TAKEN');
  expect(await lineIdOf(staffB)).toBe('U_b_old');
});

test('an expired code (over 7 days) is refused', async () => {
  const code = await createLinkCode(pool, staffB, t0);
  const later = new Date(t0.getTime() + 8 * 86400_000);
  expect(await consumeLinkCode(pool, code, 'U_b', later)).toBe('EXPIRED');
  expect(await lineIdOf(staffB)).toBe('U_b_old');
});

test('an unknown code is refused', async () => {
  expect(await consumeLinkCode(pool, 'nope', 'U_x', t0)).toBe('UNKNOWN');
});

test('issuing a new code revokes the older unused one, so a leaked old link cannot take over the account', async () => {
  const leaked = await createLinkCode(pool, staffB, t0);
  const fresh = await createLinkCode(pool, staffB, t0);
  expect(await consumeLinkCode(pool, leaked, 'U_intruder', t0)).toBe('USED');
  expect(await lineIdOf(staffB)).toBe('U_b_old');
  expect(await consumeLinkCode(pool, fresh, 'U_b_new', t0)).toBe('LINKED');
  expect(await lineIdOf(staffB)).toBe('U_b_new');
});
