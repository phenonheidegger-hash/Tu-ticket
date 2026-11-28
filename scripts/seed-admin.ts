// Usage: npm run seed:admin -- --name "ชื่อแอดมิน"
// Needs DATABASE_URL and APP_BASE_URL. Prints the link the admin opens to bind LINE.
import { Pool } from 'pg';
import { seedAdmin } from './seedAdminLib.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const name = arg('name');
  const url = process.env.DATABASE_URL;
  const base = process.env.APP_BASE_URL;
  if (!name || !url || !base) {
    console.error('usage: DATABASE_URL=... APP_BASE_URL=... npm run seed:admin -- --name "<name>"');
    process.exit(2);
  }
  const db = new Pool({ connectionString: url, max: 1 });
  try {
    const link = await seedAdmin(db, name, base, new Date());
    console.log(`สร้างแอดมิน "${name}" แล้ว เปิดลิงก์นี้ด้วยบัญชี LINE ของคนนั้นภายใน 7 วัน:\n${link}`);
  } finally {
    await db.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
