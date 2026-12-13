import { createLineHandler, type LineDeps } from '../line/dispatcher.js';
import { verifySignature } from '../line/signature.js';
import { writeApiLog } from '../line/apiLog.js';

export interface WebhookOptions {
  getDeps: () => LineDeps;
  channelSecret: string;
  // Keeps work running after the response is sent (Vercel waitUntil).
  defer: (p: Promise<unknown>) => void;
  log?: (e: unknown) => void;
  // Test seam; production uses the real LINE handler.
  makeHandler?: (deps: LineDeps) => (event: any) => Promise<void>;
}

// POST /api/line/webhook. Verifies the signature on the raw body, answers 200 at
// once (LINE recommends asynchronous processing), then handles each event on its
// own: a duplicate webhookEventId (LINE may redeliver) is skipped, and one event
// failing does not stop the others.
export function createWebhookHandler(opts: WebhookOptions): (req: Request) => Promise<Response> {
  const log = opts.log ?? ((e: unknown) => console.error('webhook event failed', e));
  // A secret pasted into the host's settings often carries a space or newline.
  const secret = opts.channelSecret.trim();
  return async (req) => {
    // An HMAC with an empty key is forgeable by anyone: refuse rather than fail open.
    if (!secret) {
      log(new Error('LINE_CHANNEL_SECRET is not set'));
      return new Response(JSON.stringify({ error: 'not configured' }), { status: 500 });
    }
    const raw = Buffer.from(await req.arrayBuffer());
    const signature = req.headers.get('x-line-signature') ?? '';
    if (!verifySignature(raw, signature, secret)) {
      // The length alone tells a wrong or mangled secret apart (LINE's is 32) without revealing it.
      log(new Error(`bad signature; the channel secret set is ${secret.length} characters`));
      return new Response(JSON.stringify({ error: 'bad signature' }), { status: 401 });
    }

    let events: any[];
    try {
      events = (JSON.parse(raw.toString('utf8')) as { events?: any[] }).events ?? [];
    } catch {
      return new Response(JSON.stringify({ error: 'bad body' }), { status: 400 });
    }

    const deps = opts.getDeps();
    const handle = (opts.makeHandler ?? createLineHandler)(deps);
    const path = new URL(req.url).pathname;

    opts.defer(
      (async () => {
        await writeApiLog(deps.db, { direction: 'in', method: 'POST', endpoint: path, status: 200, requestId: null });
        for (const event of events) {
          try {
            if (event?.webhookEventId) {
              const fresh = await deps.db.query(
                `insert into line_webhook_events (webhook_event_id) values ($1) on conflict do nothing returning 1`,
                [event.webhookEventId],
              );
              if (fresh.rowCount === 0) continue;
            }
            await handle(event);
          } catch (err) {
            log(err);
          }
        }
      })(),
    );

    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  };
}
