export async function register(): Promise<void> {
  // Only in the long-lived Node server, not during `next build` or on the edge runtime.
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.NEXT_PHASE === 'phase-production-build') return;
  if (!process.env.DATABASE_URL || !process.env.RELAY_MGMT_URL) return;
  const { startSync } = await import('./lib/sync');
  startSync();
}
