import { createHash } from 'node:crypto';
import { expect, test, vi } from 'vitest';
import { buildAuthorizeUrl, exchangeCode, pkcePair, verifyIdToken, type LoginConfig } from '../../src/auth/lineLogin.js';

const cfg: LoginConfig = { channelId: '1234567890', channelSecret: 'login-secret', redirectUri: 'https://app.example/auth/line/callback' };

test('the authorize URL carries PKCE, the add-friend prompt and Thai UI (spec 17)', () => {
  const u = new URL(buildAuthorizeUrl(cfg, 'STATE1', 'NONCE1', 'CHALLENGE1'));
  expect(u.origin + u.pathname).toBe('https://access.line.me/oauth2/v2.1/authorize');
  const p = Object.fromEntries(u.searchParams);
  expect(p).toMatchObject({
    response_type: 'code',
    client_id: '1234567890',
    redirect_uri: 'https://app.example/auth/line/callback',
    state: 'STATE1',
    nonce: 'NONCE1',
    scope: 'openid profile',
    code_challenge: 'CHALLENGE1',
    code_challenge_method: 'S256',
    bot_prompt: 'aggressive',
    ui_locales: 'th',
  });
});

test('the PKCE challenge is the base64url SHA-256 of the verifier', () => {
  const { verifier, challenge } = pkcePair();
  expect(verifier.length).toBeGreaterThanOrEqual(43);
  expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
});

test('exchangeCode posts the code, verifier and channel credentials as a form', async () => {
  const fetchFn = vi.fn().mockResolvedValue(Response.json({ id_token: 'IDT', access_token: 'AT' }));
  expect(await exchangeCode(cfg, 'CODE1', 'VERIFIER1', fetchFn)).toEqual({ idToken: 'IDT' });
  const [url, init] = fetchFn.mock.calls[0];
  expect(url).toBe('https://api.line.me/oauth2/v2.1/token');
  const form = new URLSearchParams(init.body);
  expect(Object.fromEntries(form)).toEqual({
    grant_type: 'authorization_code',
    code: 'CODE1',
    redirect_uri: cfg.redirectUri,
    client_id: cfg.channelId,
    client_secret: cfg.channelSecret,
    code_verifier: 'VERIFIER1',
  });
});

test('exchangeCode fails when LINE refuses the code', async () => {
  const fetchFn = vi.fn().mockResolvedValue(new Response('{"error":"invalid_grant"}', { status: 400 }));
  await expect(exchangeCode(cfg, 'BAD', 'V', fetchFn)).rejects.toThrow();
});

test('verifyIdToken returns the user id and checks the nonce', async () => {
  const ok = vi.fn().mockResolvedValue(Response.json({ sub: 'U_admin', nonce: 'NONCE1', aud: cfg.channelId }));
  expect(await verifyIdToken(cfg, 'IDT', 'NONCE1', ok)).toEqual({ lineUserId: 'U_admin' });
  const [url, init] = ok.mock.calls[0];
  expect(url).toBe('https://api.line.me/oauth2/v2.1/verify');
  expect(Object.fromEntries(new URLSearchParams(init.body))).toEqual({ id_token: 'IDT', client_id: cfg.channelId });

  const wrongNonce = vi.fn().mockResolvedValue(Response.json({ sub: 'U_admin', nonce: 'OTHER' }));
  await expect(verifyIdToken(cfg, 'IDT', 'NONCE1', wrongNonce)).rejects.toThrow(/nonce/);
});
