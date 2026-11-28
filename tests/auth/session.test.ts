import { expect, test } from 'vitest';
import { readSession, signSession } from '../../src/auth/session.js';

const secret = 'session-secret-for-tests-0123456789';
const t0 = new Date('2026-12-01T02:00:00Z');

test('a signed session reads back the staff id', async () => {
  const token = await signSession('S1', secret, t0);
  expect(await readSession(token, secret, t0)).toEqual({ staffId: 'S1' });
});

test('a session is valid for 8 hours and not after', async () => {
  const token = await signSession('S1', secret, t0);
  expect(await readSession(token, secret, new Date(t0.getTime() + 8 * 3600_000 - 1000))).toEqual({ staffId: 'S1' });
  expect(await readSession(token, secret, new Date(t0.getTime() + 8 * 3600_000 + 1000))).toBeNull();
});

test('a session signed with another secret, or garbage, is rejected', async () => {
  const token = await signSession('S1', 'other-secret-other-secret-0123456789', t0);
  expect(await readSession(token, secret, t0)).toBeNull();
  expect(await readSession('not-a-token', secret, t0)).toBeNull();
});
