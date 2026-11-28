import { timingSafeEqual } from 'node:crypto';

// Constant-time string comparison. An empty expected value never matches, so a
// missing secret in the environment fails closed.
export function safeEqual(given: string, expected: string): boolean {
  if (!expected) return false;
  const a = Buffer.from(given, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
