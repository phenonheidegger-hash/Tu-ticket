import { createHash, randomBytes } from 'node:crypto';

export type LoginConfig = { channelId: string; channelSecret: string; redirectUri: string };

const AUTHORIZE_URL = 'https://access.line.me/oauth2/v2.1/authorize';
const TOKEN_URL = 'https://api.line.me/oauth2/v2.1/token';
const VERIFY_URL = 'https://api.line.me/oauth2/v2.1/verify';

// PKCE (LINE Login supports S256 only).
export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

export function randomToken(): string {
  return randomBytes(16).toString('base64url');
}

// Authorization request (LINE Login v2.1, OpenID Connect). bot_prompt=aggressive
// shows the add-friend screen for the linked OA after consent (spec section 17).
export function buildAuthorizeUrl(cfg: LoginConfig, state: string, nonce: string, codeChallenge: string): string {
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: cfg.channelId,
    redirect_uri: cfg.redirectUri,
    state,
    nonce,
    scope: 'openid profile',
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    bot_prompt: 'aggressive',
    ui_locales: 'th',
  });
  return `${AUTHORIZE_URL}?${q.toString()}`;
}

export async function exchangeCode(
  cfg: LoginConfig,
  code: string,
  codeVerifier: string,
  fetchFn: typeof fetch,
): Promise<{ idToken: string }> {
  const res = await fetchFn(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: cfg.redirectUri,
      client_id: cfg.channelId,
      client_secret: cfg.channelSecret,
      code_verifier: codeVerifier,
    }).toString(),
  });
  if (!res.ok) throw new Error(`LINE token endpoint answered ${res.status}`);
  const body = (await res.json()) as { id_token?: string };
  if (!body.id_token) throw new Error('LINE token response had no id_token');
  return { idToken: body.id_token };
}

// Uses LINE's verify endpoint (checks signature, audience and expiry), then checks
// that the nonce is the one this login started with. Tokens are never stored.
export async function verifyIdToken(
  cfg: LoginConfig,
  idToken: string,
  nonce: string,
  fetchFn: typeof fetch,
): Promise<{ lineUserId: string }> {
  const res = await fetchFn(VERIFY_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ id_token: idToken, client_id: cfg.channelId }).toString(),
  });
  if (!res.ok) throw new Error(`LINE verify endpoint answered ${res.status}`);
  const body = (await res.json()) as { sub?: string; nonce?: string };
  if (body.nonce !== nonce) throw new Error('ID token nonce does not match');
  if (!body.sub) throw new Error('ID token has no subject');
  return { lineUserId: body.sub };
}

// A LIFF app's ID token (liff.getIDToken()). LINE's verify endpoint checks the
// signature, expiry and that it was issued for our LINE Login channel; LIFF gives
// no way to set a nonce, so none is checked.
export async function verifyLiffIdToken(
  channelId: string,
  idToken: string,
  fetchFn: typeof fetch,
): Promise<{ lineUserId: string }> {
  const res = await fetchFn(VERIFY_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ id_token: idToken, client_id: channelId }).toString(),
  });
  if (!res.ok) throw new Error(`LINE verify endpoint answered ${res.status}`);
  const body = (await res.json()) as { sub?: string };
  if (!body.sub) throw new Error('ID token has no subject');
  return { lineUserId: body.sub };
}
