import { messagingApi } from '@line/bot-sdk';
import type { Notifier, PushResult } from './notifier.js';

// The part of the LINE client this app uses. Tests pass a fake; production passes
// the SDK client made by createLineClient.
export interface PushClient {
  pushMessage(req: { to: string; messages: object[] }): Promise<unknown>;
}

export function createLineClient(channelAccessToken: string): PushClient {
  return new messagingApi.MessagingApiClient({ channelAccessToken }) as unknown as PushClient;
}

// Ruling (Task 6/13): HTTP 429 maps to QUOTA. Any other failure maps to OTHER.
// NOT_FRIEND is not produced yet, because the error body LINE returns for a user
// who has not added the OA has not been confirmed; until it is, a non-friend is
// reported as OTHER and still moves the ticket on.
export function createLineNotifier(client: PushClient): Notifier {
  return {
    async push(to, messages): Promise<PushResult> {
      try {
        await client.pushMessage({ to, messages });
        return { ok: true };
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        return { ok: false, reason: status === 429 ? 'QUOTA' : 'OTHER' };
      }
    },
  };
}
