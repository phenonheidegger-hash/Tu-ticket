// Cloudflare Worker whose only job is to be the system's clock: on every cron
// trigger it calls the app's tick endpoint. No application logic lives here.

export interface Env {
  TICK_URL: string; // e.g. https://<app>/api/cron/tick (a plain var)
  CRON_SECRET: string; // set with `wrangler secret put CRON_SECRET`
}

interface ScheduledInfo {
  cron: string;
  scheduledTime: number;
}

interface Ctx {
  waitUntil(p: Promise<unknown>): void;
}

export default {
  async scheduled(_event: ScheduledInfo, env: Env, _ctx: Ctx): Promise<void> {
    const res = await fetch(env.TICK_URL, {
      method: 'POST',
      headers: { 'x-cron-secret': env.CRON_SECRET },
    });
    if (!res.ok) {
      // Throwing marks this run as failed in the Cloudflare dashboard.
      throw new Error(`tick failed with HTTP ${res.status}`);
    }
  },
};
