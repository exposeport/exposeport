import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { env } from '@/env';
import * as schema from './schema';

export type Db = PostgresJsDatabase<typeof schema>;

// One pool per process, surviving dev hot reloads.
const globalForDb = globalThis as unknown as { __exposeportDb?: Db };

export function getDb(): Db {
  if (!globalForDb.__exposeportDb) {
    globalForDb.__exposeportDb = drizzle(postgres(env.databaseUrl, { max: 10 }), { schema });
  }
  return globalForDb.__exposeportDb;
}

export { schema };
