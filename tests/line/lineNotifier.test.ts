import { expect, test, vi } from 'vitest';
import { createLineNotifier } from '../../src/line/lineNotifier.js';

// The LINE client is injected, so the mapping from errors to reasons is tested
// without the network. The status codes are a ruling (see the ledger): 429 means
// quota; anything else is OTHER, and NOT_FRIEND is not yet confirmed against LINE.

test('a successful push returns ok and sends the messages to the user', async () => {
  const pushMessage = vi.fn().mockResolvedValue({});
  const n = createLineNotifier({ pushMessage });
  const res = await n.push('UA', [{ type: 'text', text: 'hi' }]);
  expect(res).toEqual({ ok: true });
  expect(pushMessage).toHaveBeenCalledWith({ to: 'UA', messages: [{ type: 'text', text: 'hi' }] });
});

test('HTTP 429 from LINE maps to QUOTA', async () => {
  const pushMessage = vi.fn().mockRejectedValue(Object.assign(new Error('rate'), { statusCode: 429 }));
  const res = await createLineNotifier({ pushMessage }).push('UA', []);
  expect(res).toEqual({ ok: false, reason: 'QUOTA' });
});

test('any other failure maps to OTHER', async () => {
  const pushMessage = vi.fn().mockRejectedValue(new Error('network down'));
  const res = await createLineNotifier({ pushMessage }).push('UA', []);
  expect(res).toEqual({ ok: false, reason: 'OTHER' });
});
