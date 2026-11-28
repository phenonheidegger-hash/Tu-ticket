import { createPool } from './db/pool.js';
import { runMigrations } from './db/migrate.js';
import { buildServer } from './server.js';
import { startWorker } from './jobs/worker.js';
import { createLineClient, createLineNotifier } from './line/lineNotifier.js';

// Entry point. Reads configuration from the environment (see .env.example).
// Admin sign-in is not decided yet, so resolveUser refuses everyone: every admin
// route answers 401 until a real resolver is written (see docs/runbook.md).

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`missing environment variable ${name}`);
  return v;
}

async function main(): Promise<void> {
  const databaseUrl = required('DATABASE_URL');
  const db = createPool(databaseUrl);
  await runMigrations(db);

  const notifier = createLineNotifier(createLineClient(required('LINE_CHANNEL_ACCESS_TOKEN')));
  const boss = await startWorker({ databaseUrl, db, notifier });

  const app = await buildServer({
    db,
    channelSecret: required('LINE_CHANNEL_SECRET'),
    notifier,
    queue: { send: (name, data, options) => boss.send(name, data as object, options) },
    feedSecret: required('FEED_SECRET'),
    resolveUser: async () => null,
  });

  const port = Number(process.env.PORT ?? 3000);
  await app.listen({ port, host: '0.0.0.0' });
  console.log(`listening on ${port}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
