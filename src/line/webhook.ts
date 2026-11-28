import { verifySignature } from './signature.js';

export interface WebhookDeps {
  channelSecret: string;
  // Called once per LINE event after the signature has been verified.
  handleEvent: (event: unknown) => Promise<void>;
}

export async function handleWebhook(
  deps: WebhookDeps,
  rawBody: Buffer,
  signature: string,
): Promise<{ status: 200 | 401 }> {
  if (!verifySignature(rawBody, signature, deps.channelSecret)) {
    return { status: 401 };
  }
  const payload = JSON.parse(rawBody.toString('utf8')) as { events?: unknown[] };
  for (const event of payload.events ?? []) {
    await deps.handleEvent(event);
  }
  return { status: 200 };
}
