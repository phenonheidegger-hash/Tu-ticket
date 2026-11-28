import EmbeddedPostgres from 'embedded-postgres';
import { mkdtempSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client, Pool } from 'pg';
import { runMigrations } from '../../src/db/migrate.js';

// Asks the OS for a free port. A random pick in a fixed range collided with
// instances left running by earlier interrupted runs ("Unknown Error" on start).
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

// Starts a throwaway PostgreSQL instance (binaries live in node_modules),
// applies all migrations, and returns a pool plus a stop function. If start-up
// fails partway, the instance is stopped so it cannot linger and hold a port.
export async function startTestDb(): Promise<{ pool: Pool; stop: () => Promise<void> }> {
  const port = await freePort();
  const pg = new EmbeddedPostgres({
    databaseDir: mkdtempSync(path.join(tmpdir(), 'pgdata-')),
    user: 'postgres',
    password: 'testpw',
    port,
    persistent: false,
    onLog: () => {},
    onError: () => {},
  });

  let pool: Pool | undefined;
  try {
    await pg.initialise();
    await pg.start();
    // The cluster's locale can be a single-byte code page on Windows, so the
    // database is created explicitly as UTF8 (Thai text must round-trip).
    const admin = new Client({ connectionString: `postgres://postgres:testpw@localhost:${port}/postgres` });
    await admin.connect();
    await admin.query(`create database app encoding 'UTF8' template template0`);
    await admin.end();

    pool = new Pool({ connectionString: `postgres://postgres:testpw@localhost:${port}/app` });
    await runMigrations(pool);
  } catch (err) {
    await pool?.end().catch(() => {});
    await pg.stop().catch(() => {});
    throw err;
  }

  const ready = pool;
  return {
    pool: ready,
    stop: async () => {
      await ready.end();
      await pg.stop();
    },
  };
}
