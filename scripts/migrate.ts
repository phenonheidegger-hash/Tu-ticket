// Usage: DATABASE_URL=... npm run migrate
// Applies db/migrations/*.sql that have not run yet (tracked in schema_migrations).
import { Pool } from 'pg';
import { runMigrations } from '../src/db/migrate.js';

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is not set');
    process.exit(2);
  }
  const db = new Pool({ connectionString: url, max: 1 });
  try {
    await runMigrations(db);
    const done = await db.query('select name from schema_migrations order by name');
    console.log(`migrations applied: ${done.rows.map((r) => r.name).join(', ')}`);
  } finally {
    await db.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
