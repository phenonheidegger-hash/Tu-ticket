import { expect, test, vi } from 'vitest';
import { createLineNotifier, type ApiLogEntry } from '../../src/line/lineNotifier.js';

// The SDK's HTTPFetchError carries `status` (not `statusCode`).
const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });
const noSleep = async () => {};

test('a push sends the retry key and logs the request id and status', async () => {
  const pushMessage = vi.fn().mockResolvedValue({ requestId: 'req-1' });
  const logs: ApiLogEntry[] = [];
  const n = createLineNotifier({ pushMessage, replyMessage: vi.fn() }, { log: async (e) => void logs.push(e), sleep: noSleep });

  const res = await n.push('UA', [{ type: 'text', text: 'hi' }], { retryKey: 'k-1' });

  expect(res).toEqual({ ok: true });
  expect(pushMessage).toHaveBeenCalledWith({ to: 'UA', messages: [{ type: 'text', text: 'hi' }] }, 'k-1');
  expect(logs).toEqual([
    { direction: 'out', method: 'POST', endpoint: '/v2/bot/message/push', status: 200, requestId: 'req-1' },
  ]);
});

test('HTTP 429 maps to QUOTA and is not retried', async () => {
  const pushMessage = vi.fn().mockRejectedValue(httpError(429));
  const res = await createLineNotifier({ pushMessage, replyMessage: vi.fn() }, { sleep: noSleep }).push('UA', [], {
    retryKey: 'k',
  });
  expect(res).toEqual({ ok: false, reason: 'QUOTA' });
  expect(pushMessage).toHaveBeenCalledTimes(1);
});

test('HTTP 500 is retried with the same retry key, then succeeds', async () => {
  const pushMessage = vi.fn().mockRejectedValueOnce(httpError(500)).mockResolvedValueOnce({ requestId: 'r2' });
  const res = await createLineNotifier({ pushMessage, replyMessage: vi.fn() }, { sleep: noSleep }).push('UA', [], {
    retryKey: 'same',
  });
  expect(res).toEqual({ ok: true });
  expect(pushMessage).toHaveBeenCalledTimes(2);
  expect(pushMessage.mock.calls[1][1]).toBe('same');
});

test('HTTP 409 (retry key already accepted) counts as delivered', async () => {
  const pushMessage = vi.fn().mockRejectedValue(httpError(409));
  const res = await createLineNotifier({ pushMessage, replyMessage: vi.fn() }, { sleep: noSleep }).push('UA', [], {
    retryKey: 'k',
  });
  expect(res).toEqual({ ok: true });
});

test('any other failure maps to OTHER', async () => {
  const pushMessage = vi.fn().mockRejectedValue(httpError(400));
  const res = await createLineNotifier({ pushMessage, replyMessage: vi.fn() }, { sleep: noSleep }).push('UA', []);
  expect(res).toEqual({ ok: false, reason: 'OTHER' });
});

test('a reply uses the reply token and is logged', async () => {
  const replyMessage = vi.fn().mockResolvedValue({ requestId: 'rr' });
  const logs: ApiLogEntry[] = [];
  const n = createLineNotifier({ pushMessage: vi.fn(), replyMessage }, { log: async (e) => void logs.push(e), sleep: noSleep });
  expect(await n.reply('RT1', [{ type: 'text', text: 'ok' }])).toEqual({ ok: true });
  expect(replyMessage).toHaveBeenCalledWith({ replyToken: 'RT1', messages: [{ type: 'text', text: 'ok' }] });
  expect(logs[0].endpoint).toBe('/v2/bot/message/reply');
});
