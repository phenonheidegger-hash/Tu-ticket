import { createHmac, timingSafeEqual } from 'node:crypto';

// LINE signs the raw request body with HMAC-SHA256 keyed by the channel secret.
// Both sides are compared as base64 text, in constant time. Comparing decoded
// bytes would accept trailing junk, because Buffer.from(…, 'base64') stops at
// the first '=' (found by the signature test).
export function verifySignature(rawBody: Buffer, signatureHeader: string, channelSecret: string): boolean {
  const expected = Buffer.from(
    createHmac('sha256', channelSecret).update(rawBody).digest('base64'),
    'utf8',
  );
  const given = Buffer.from(signatureHeader, 'utf8');
  if (given.length !== expected.length) return false;
  return timingSafeEqual(given, expected);
}
