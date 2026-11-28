import { createHmac } from 'node:crypto';
import { expect, test, vi } from 'vitest';
import { verifySignature } from '../../src/line/signature.js';
import { handleWebhook } from '../../src/line/webhook.js';

const secret = 'test-channel-secret';
const body = Buffer.from(JSON.stringify({ events: [{ type: 'message' }] }));
const good = createHmac('sha256', secret).update(body).digest('base64');

test('accepts the HMAC-SHA256 base64 signature of the raw body', () => {
  expect(verifySignature(body, good, secret)).toBe(true);
});

test('rejects a wrong signature, a different secret, and a wrong-length signature', () => {
  expect(verifySignature(body, 'AAAA', secret)).toBe(false);
  expect(verifySignature(body, good, 'other-secret')).toBe(false);
  expect(verifySignature(body, good + 'extra', secret)).toBe(false);
});

test('webhook returns 401 and calls nothing when the signature is bad', async () => {
  const handleEvent = vi.fn();
  const res = await handleWebhook({ channelSecret: secret, handleEvent }, body, 'bad');
  expect(res.status).toBe(401);
  expect(handleEvent).not.toHaveBeenCalled();
});

test('webhook returns 200 and passes each event to the handler when the signature is good', async () => {
  const handleEvent = vi.fn().mockResolvedValue(undefined);
  const res = await handleWebhook({ channelSecret: secret, handleEvent }, body, good);
  expect(res.status).toBe(200);
  expect(handleEvent).toHaveBeenCalledWith({ type: 'message' });
});
