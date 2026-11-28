import { SignJWT, jwtVerify, type JWTPayload } from 'jose';

export const SESSION_COOKIE = 'tl_session';
export const SESSION_HOURS = 8;
export const OAUTH_COOKIE = 'tl_oauth';
export const OAUTH_MINUTES = 10;

const key = (secret: string) => new TextEncoder().encode(secret);
const seconds = (d: Date) => Math.floor(d.getTime() / 1000);

// Signs any small payload as an HS256 JWT that expires after ttlSeconds.
export async function signToken(payload: JWTPayload, secret: string, now: Date, ttlSeconds: number): Promise<string> {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt(seconds(now))
    .setExpirationTime(seconds(now) + ttlSeconds)
    .sign(key(secret));
}

// Returns the payload, or null for a bad signature, expiry, or garbage.
export async function readToken(token: string, secret: string, now: Date): Promise<JWTPayload | null> {
  try {
    const { payload } = await jwtVerify(token, key(secret), { algorithms: ['HS256'], currentDate: now });
    return payload;
  } catch {
    return null;
  }
}

export async function signSession(staffId: string, secret: string, now: Date): Promise<string> {
  return signToken({ sub: staffId }, secret, now, SESSION_HOURS * 3600);
}

export async function readSession(token: string, secret: string, now: Date): Promise<{ staffId: string } | null> {
  const p = await readToken(token, secret, now);
  return p && typeof p.sub === 'string' ? { staffId: p.sub } : null;
}
