import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://exposeport:exposeport@127.0.0.1:5446/exposeport';

/** Applies migrations to the dev database (start it with `pnpm dev:db`). */
export default function setup(): void {
  execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/migrate.mjs', import.meta.url))], {
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: 'inherit',
  });
}
