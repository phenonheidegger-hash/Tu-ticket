import { messagingApi } from '@line/bot-sdk';
import type { Notifier, PushResult } from './notifier.js';

// The part of the LINE client this app uses. Tests pass a fake; production passes
// createLineClient, which reads the request id from the response headers.
export interface PushClient {
  pushMessage(req: { to: string; messages: object[] }, retryKey?: string): Promise<{ requestId?: string }>;
  replyMessage(req: { replyToken: string; messages: object[] }): Promise<{ requestId?: string }>;
}

// One row of line_api_log (LINE recommends keeping these; spec section 17).
export interface ApiLogEntry {
  direction: 'out' | 'in';
  method: string;
  endpoint: string;
  status: number | null;
  requestId: string | null;
}

export function createLineClient(channelAccessToken: string): PushClient {
  const client = new messagingApi.MessagingApiClient({ channelAccessToken });
  const idOf = (r: { httpResponse: Response }) => r.httpResponse.headers.get('x-line-request-id') ?? undefined;
  return {
    async pushMessage(req, retryKey) {
      return { requestId: idOf(await client.pushMessageWithHttpInfo(req as messagingApi.PushMessageRequest, retryKey)) };
    },
    async replyMessage(req) {
      return { requestId: idOf(await client.replyMessageWithHttpInfo(req as messagingApi.ReplyMessageRequest)) };
    },
  };
}

// The SDK's HTTPFetchError carries `status` and `headers`.
const statusOf = (err: unknown): number | undefined => {
  const e = err as { status?: number; statusCode?: number };
  return e.status ?? e.statusCode;
};
const requestIdOf = (err: unknown): string | null =>
  (err as { headers?: { get?: (h: string) => string | null } }).headers?.get?.('x-line-request-id') ?? null;

// Mapping (LINE "Retry failed API requests"): 409 means the retry key was already
// accepted, so it counts as delivered; 429 is quota or rate limit and is not retried;
// 5xx and network errors are retried twice with the same retry key; other 4xx are final.
export function createLineNotifier(
  client: PushClient,
  opts: { log?: (e: ApiLogEntry) => Promise<void>; sleep?: (ms: number) => Promise<void> } = {},
): Notifier {
  const log = opts.log ?? (async () => {});
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  async function call(endpoint: string, send: () => Promise<{ requestId?: string }>, retryable: boolean): Promise<PushResult> {
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await send();
        await log({ direction: 'out', method: 'POST', endpoint, status: 200, requestId: res.requestId ?? null });
        return { ok: true };
      } catch (err) {
        const status = statusOf(err);
        await log({ direction: 'out', method: 'POST', endpoint, status: status ?? null, requestId: requestIdOf(err) });
        if (status === 409) return { ok: true };
        if (status === 429) return { ok: false, reason: 'QUOTA' };
        const transient = status === undefined || status >= 500;
        if (retryable && transient && attempt < 2) {
          await sleep(500 * 2 ** attempt);
          continue;
        }
        return { ok: false, reason: 'OTHER' };
      }
    }
  }

  return {
    push: (to, messages, o) =>
      call('/v2/bot/message/push', () => client.pushMessage({ to, messages }, o?.retryKey), Boolean(o?.retryKey)),
    reply: (replyToken, messages) =>
      call('/v2/bot/message/reply', () => client.replyMessage({ replyToken, messages }), false),
  };
}
