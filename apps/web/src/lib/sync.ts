import { recheckDomains } from './domains';
import { and, eq, inArray, isNull, lt, notInArray, or, sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { tunnels, usageDaily, user } from '@/db/schema';
import { purgeExpiredDeviceLogins } from './device-login';
import { drainRelayUsage, listRelaySessions, RelayUnavailableError } from './relay-client';

const EPHEMERAL_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * One reconciliation pass between the relay (authority for what is online) and the database:
 * stamps `last_online_at`, folds usage counters into `usage_daily`, and garbage-collects temporary
 * names and expired login codes. Reporting only; nothing here grants or revokes access.
 */
let domainCheckRunning = false;

/**
 * Custom domains: finish pending verifications and re-check live ones. Runs beside the tick, never
 * inside it, so slow DNS for somebody's domain cannot delay usage collection. One pass at a time.
 */
function recheckDomainsInBackground(): void {
  if (domainCheckRunning) return;
  domainCheckRunning = true;
  recheckDomains()
    .catch((error: unknown) => console.error('[sync] domain re-check failed:', (error as Error).message))
    .finally(() => {
      domainCheckRunning = false;
    });
}

export async function runSyncTick(): Promise<{ online: number; usageRows: number; relayReachable: boolean }> {
  const db = getDb();
  await purgeExpiredDeviceLogins();
  recheckDomainsInBackground();

  let sessions;
  let usage;
  try {
    sessions = await listRelaySessions();
    usage = await drainRelayUsage();
  } catch (error) {
    if (error instanceof RelayUnavailableError) {
      // Without the relay we do not know what is online, so we must not garbage-collect names.
      return { online: 0, usageRows: 0, relayReachable: false };
    }
    throw error;
  }

  const onlineIds = sessions.map((s) => s.tunnelId);
  if (onlineIds.length > 0) {
    await db.update(tunnels).set({ lastOnlineAt: new Date() }).where(inArray(tunnels.id, onlineIds));
  }

  let usageRows = 0;
  if (usage.length > 0) {
    // Tickets outlive nothing, but a user may have been deleted since: only count existing accounts.
    const known = new Set(
      (await db.select({ id: user.id }).from(user).where(inArray(user.id, usage.map((u) => u.userId)))).map((r) => r.id),
    );
    const day = new Date().toISOString().slice(0, 10);
    for (const entry of usage) {
      if (!known.has(entry.userId)) continue;
      await db
        .insert(usageDaily)
        .values({ userId: entry.userId, day, requests: entry.requests, bytesIn: entry.bytesIn, bytesOut: entry.bytesOut })
        .onConflictDoUpdate({
          target: [usageDaily.userId, usageDaily.day],
          set: {
            requests: sql`${usageDaily.requests} + ${entry.requests}`,
            bytesIn: sql`${usageDaily.bytesIn} + ${entry.bytesIn}`,
            bytesOut: sql`${usageDaily.bytesOut} + ${entry.bytesOut}`,
          },
        });
      usageRows++;
    }
  }

  const cutoff = new Date(Date.now() - EPHEMERAL_TTL_MS);
  await db.delete(tunnels).where(and(
    eq(tunnels.ephemeral, true),
    or(lt(tunnels.lastOnlineAt, cutoff), and(isNull(tunnels.lastOnlineAt), lt(tunnels.createdAt, cutoff))),
    onlineIds.length > 0 ? notInArray(tunnels.id, onlineIds) : undefined,
  ));

  return { online: onlineIds.length, usageRows, relayReachable: true };
}

const globalForSync = globalThis as unknown as { __exposeportSync?: NodeJS.Timeout };

/** Starts the once-a-minute sync in this process (called from instrumentation). */
export function startSync(): void {
  if (globalForSync.__exposeportSync) return;
  let relayWasReachable = true;
  globalForSync.__exposeportSync = setInterval(() => {
    runSyncTick().then(
      (result) => {
        if (result.relayReachable !== relayWasReachable) {
          console.warn(result.relayReachable ? '[sync] relay reachable again' : '[sync] relay management API unreachable');
          relayWasReachable = result.relayReachable;
        }
      },
      (error) => console.error('[sync] tick failed', error),
    );
  }, 60_000);
  globalForSync.__exposeportSync.unref();
}
