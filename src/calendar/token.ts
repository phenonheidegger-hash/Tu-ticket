import { createHmac, timingSafeEqual } from 'node:crypto';

// Per-staff feed token: HMAC-SHA256 of the staff id, hex. Not guessable, and it can
// be rotated by changing the secret. Revocation of a single token is not built.
export function feedTokenFor(staffId: string, secret: string): string {
  return createHmac('sha256', secret).update(`feed:${staffId}`).digest('hex');
}

export function verifyFeedToken(staffId: string, token: string, secret: string): boolean {
  const expected = Buffer.from(feedTokenFor(staffId, secret), 'utf8');
  const given = Buffer.from(token, 'utf8');
  if (given.length !== expected.length) return false;
  return timingSafeEqual(given, expected);
}
