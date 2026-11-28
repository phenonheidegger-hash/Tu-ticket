import { afterEach, expect, test, vi } from 'vitest';
import worker from '../../cron-worker/src/index.js';

const env = { TICK_URL: 'https://app.example/api/cron/tick', CRON_SECRET: 'cron-secret-test' };
const ctx = { waitUntil: () => {} };

afterEach(() => {
  vi.unstubAllGlobals();
});

test('each scheduled run POSTs to the tick URL with the secret header', async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response('{"stuck":0,"summaries":0}', { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);

  await worker.scheduled({ cron: '* 0-13 * * *', scheduledTime: Date.now() }, env, ctx);

  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe(env.TICK_URL);
  expect(init.method).toBe('POST');
  expect(init.headers['x-cron-secret']).toBe('cron-secret-test');
});

test('a non-2xx answer makes the run fail, so Cloudflare records it', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('boom', { status: 500 })));
  await expect(worker.scheduled({ cron: '* 0-13 * * *', scheduledTime: Date.now() }, env, ctx)).rejects.toThrow(/500/);
});

test('the cron keeps ticking until 21:15 Bangkok so windows opened just before 21:00 still close', async () => {
  const { readFileSync } = await import('node:fs');
  const toml = readFileSync(new URL('../../cron-worker/wrangler.toml', import.meta.url), 'utf8');
  expect(toml).toContain('"* 0-13 * * *"');
  expect(toml).toContain('"0-15 14 * * *"');
});
