// Applies pending Drizzle migrations. Runs before `next dev` and `next start`.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}

const client = postgres(url, { max: 1, onnotice: () => {} });
try {
  await migrate(drizzle(client), { migrationsFolder: join(dirname(fileURLToPath(import.meta.url)), '..', 'drizzle') });
  console.log('migrations applied');
} catch (error) {
  console.error('migration failed:', error);
  process.exitCode = 1;
} finally {
  await client.end();
}
