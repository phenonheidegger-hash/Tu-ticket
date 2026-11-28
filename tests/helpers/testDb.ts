import EmbeddedPostgres from 'embedded-postgres';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client, Pool } from 'pg';
import { runMigrations } from '../../src/db/migrate.js';

// Starts a throwaway PostgreSQL instance (binaries live in node_modules),
// applies all migrations, and returns a pool plus a stop function.
export async function startTestDb(): Promise<{ pool: Pool; stop: () => Promise<void> }> {
  const port = 54000 + Math.floor(Math.random() * 2000);
  const pg = new EmbeddedPostgres({
    databaseDir: mkdtempSync(path.join(tmpdir(), 'pgdata-')),
    user: 'postgres',
    password: 'testpw',
    port,
    persistent: false,
    onLog: () => {},
    onError: () => {},
  });
  await pg.initialise();
  await pg.start();
  // The cluster's locale can be a single-byte code page on Windows, so the
  // database is created explicitly as UTF8 (Thai text must round-trip).
  const admin = new Client({ connectionString: `postgres://postgres:testpw@localhost:${port}/postgres` });
  await admin.connect();
  await admin.query(`create database app encoding 'UTF8' template template0`);
  await admin.end();

  const pool = new Pool({ connectionString: `postgres://postgres:testpw@localhost:${port}/app` });
  await runMigrations(pool);

  return {
    pool,
    stop: async () => {
      await pool.end();
      await pg.stop();
    },
  };
}
