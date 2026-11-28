import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb } from '../helpers/testDb.js';
import { consumeLinkCode, createLinkCode, createPresenterLinkCode } from '../../src/auth/linkCodes.js';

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
  await pool.query('truncate staff_link_codes, staff, external_presenters restart identity cascade');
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

test('a presenter link code links the presenter and approves them', async () => {
  const p = (await pool.query(`insert into external_presenters (name) values ('Guest') returning id`)).rows[0].id;
  const code = await createPresenterLinkCode(pool, p, t0);
  expect(await consumeLinkCode(pool, code, 'U_guest', t0)).toBe('PRESENTER_LINKED');
  const row = (await pool.query('select line_user_id, status from external_presenters where id = $1', [p])).rows[0];
  expect(row).toEqual({ line_user_id: 'U_guest', status: 'APPROVED' });
  expect(await consumeLinkCode(pool, code, 'U_guest', t0)).toBe('USED');
});

test('a LINE account linked to staff cannot be linked as a presenter, and the reverse (Review Focus 5)', async () => {
  const p = (await pool.query(`insert into external_presenters (name) values ('Guest') returning id`)).rows[0].id;
  expect(await consumeLinkCode(pool, await createPresenterLinkCode(pool, p, t0), 'U_b_old', t0)).toBe('LINE_ID_TAKEN');
  expect((await pool.query('select line_user_id, status from external_presenters where id = $1', [p])).rows[0]).toEqual({
    line_user_id: null,
    status: 'PENDING',
  });
  await consumeLinkCode(pool, await createPresenterLinkCode(pool, p, t0), 'U_guest', t0);
  expect(await consumeLinkCode(pool, await createLinkCode(pool, staffA, t0), 'U_guest', t0)).toBe('LINE_ID_TAKEN');
  expect(await lineIdOf(staffA)).toBeNull();
});

test("a new presenter link revokes that presenter's older one", async () => {
  const p = (await pool.query(`insert into external_presenters (name) values ('Guest') returning id`)).rows[0].id;
  const old = await createPresenterLinkCode(pool, p, t0);
  await createPresenterLinkCode(pool, p, t0);
  expect(await consumeLinkCode(pool, old, 'U_guest', t0)).toBe('USED');
});

test('linking a suspended presenter binds LINE but keeps them suspended', async () => {
  const p = (await pool.query(`insert into external_presenters (name, status) values ('Guest', 'SUSPENDED') returning id`)).rows[0].id;
  expect(await consumeLinkCode(pool, await createPresenterLinkCode(pool, p, t0), 'U_guest', t0)).toBe('PRESENTER_LINKED');
  expect((await pool.query('select status from external_presenters where id = $1', [p])).rows[0].status).toBe('SUSPENDED');
});
