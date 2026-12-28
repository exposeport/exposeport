import { randomBytes, randomUUID, type KeyObject } from 'node:crypto';
import { and, count, desc, eq, lt, or, sql } from 'drizzle-orm';
import {
  checkTunnelName,
  generateTunnelName,
  loadTicketPrivateKey,
  MAX_CUSTOM_HOSTS_PER_TUNNEL,
  signTicket,
  TICKET_TTL_SECONDS,
  type ErrorCode,
} from '@exposeport/protocol';
import { getDb } from '@/db';
import { accountFlags, blockedNames, customDomains, tunnels, type TunnelRow } from '@/db/schema';
import { env, tunnelUrl } from '@/env';
import { killRelaySessions, listRelaySessions, RelayUnavailableError } from './relay-client';

export class TunnelError extends Error {
  constructor(
    public readonly code: ErrorCode,
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'TunnelError';
  }
}

type Tx = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

async function assertNotSuspended(tx: Tx, userId: string): Promise<number | null> {
  const [flag] = await tx.select().from(accountFlags).where(eq(accountFlags.userId, userId));
  if (flag?.bannedAt) {
    throw new TunnelError('account_suspended', 403, 'This account is suspended. Contact abuse@exposeport.com if you think this is a mistake.');
  }
  return flag?.maxTunnels ?? null;
}

/**
 * Claims `wanted` for the account, or returns the row if the account already holds it. Must run inside
 * a transaction holding the per-account advisory lock. The unique index on `tunnels.name` decides races
 * between accounts.
 */
async function claimName(tx: Tx, userId: string, wanted: string, markOnline: boolean): Promise<TunnelRow> {
  const [existing] = await tx.select().from(tunnels).where(eq(tunnels.name, wanted));
  if (existing) {
    if (existing.userId !== userId) {
      throw new TunnelError('name_taken', 409, `"${wanted}" is already taken by another account.`);
    }
    // Using or reserving a temporary name by choice makes it a kept one.
    const patch = { ...(markOnline ? { lastOnlineAt: new Date() } : {}), ...(existing.ephemeral ? { ephemeral: false } : {}) };
    if (Object.keys(patch).length) await tx.update(tunnels).set(patch).where(eq(tunnels.id, existing.id));
    return { ...existing, ...patch };
  }
  const [blocked] = await tx.select().from(blockedNames).where(eq(blockedNames.name, wanted));
  if (blocked) throw new TunnelError('name_reserved', 400, `"${wanted}" is not available.`);
  const [reserved] = await tx
    .select({ n: count() })
    .from(tunnels)
    .where(and(eq(tunnels.userId, userId), eq(tunnels.ephemeral, false)));
  if ((reserved?.n ?? 0) >= env.maxReservedNames) {
    throw new TunnelError('name_limit', 409,
      `You have ${env.maxReservedNames} reserved tunnel names, which is the maximum. Release one you no longer use.`);
  }
  const [created] = await tx
    .insert(tunnels)
    .values({ id: randomUUID(), userId, name: wanted, ephemeral: false, lastOnlineAt: markOnline ? new Date() : null })
    .onConflictDoNothing({ target: tunnels.name })
    .returning();
  // Another account claimed the name between our read and our insert.
  if (!created) throw new TunnelError('name_taken', 409, `"${wanted}" is already taken by another account.`);
  return created;
}

/**
 * Reserves a tunnel name without opening a tunnel. A reserved name stays with the account until it is
 * released: it does not expire, whether or not a tunnel is ever started on it.
 */
export async function reserveTunnelName(userId: string, requestedName: string): Promise<{ name: string; url: string }> {
  const check = checkTunnelName(requestedName);
  if (!check.ok) throw new TunnelError(check.error, 400, check.message);
  const row = await getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${userId}, 0))`);
    await assertNotSuspended(tx, userId);
    return claimName(tx, userId, check.name, false);
  });
  return { name: row.name, url: tunnelUrl(row.name) };
}

export interface TunnelGrant {
  ticket: string;
  connectUrl: string;
  publicUrl: string;
  name: string;
}

const EPHEMERAL_TTL_MS = 24 * 60 * 60 * 1000;

let cachedKey: KeyObject | null = null;
const signingKey = (): KeyObject => (cachedKey ??= loadTicketPrivateKey(env.ticketPrivateKey));

/**
 * Claims (or re-uses) a tunnel name for an account and issues a relay ticket for it.
 *
 * Everything runs in one transaction under a per-account advisory lock, so parallel calls from the same
 * account cannot overshoot the name caps. Ownership between accounts is decided by the unique index on
 * `tunnels.name`: of two accounts racing for a free name, exactly one insert wins.
 */
export async function grantTunnel(input: { userId: string; tokenId: string; requestedName?: string }): Promise<TunnelGrant> {
  const { userId, tokenId } = input;
  let wanted: string | null = null;
  if (input.requestedName !== undefined) {
    const check = checkTunnelName(input.requestedName);
    if (!check.ok) throw new TunnelError(check.error, 400, check.message);
    wanted = check.name;
  }

  let maxTunnels = env.maxOnlineTunnels;
  const row = await getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${userId}, 0))`);

    maxTunnels = (await assertNotSuspended(tx, userId)) ?? env.maxOnlineTunnels;

    if (wanted) return claimName(tx, userId, wanted, true);

    // No name requested: temporary name. Drop this account's stale ones first, then cap what is left.
    const cutoff = new Date(Date.now() - EPHEMERAL_TTL_MS);
    await tx.delete(tunnels).where(and(
      eq(tunnels.userId, userId),
      eq(tunnels.ephemeral, true),
      or(lt(tunnels.lastOnlineAt, cutoff), and(sql`${tunnels.lastOnlineAt} is null`, lt(tunnels.createdAt, cutoff))),
    ));
    const [temporary] = await tx
      .select({ n: count() })
      .from(tunnels)
      .where(and(eq(tunnels.userId, userId), eq(tunnels.ephemeral, true)));
    if ((temporary?.n ?? 0) >= env.maxTemporaryNames) {
      throw new TunnelError('name_limit', 409,
        'Too many temporary tunnel names were created recently. Use --name to reuse one, or try again later.');
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      const [created] = await tx
        .insert(tunnels)
        .values({ id: randomUUID(), userId, name: generateTunnelName((n) => randomBytes(n)), ephemeral: true, lastOnlineAt: new Date() })
        .onConflictDoNothing({ target: tunnels.name })
        .returning();
      if (created) return created;
    }
    throw new TunnelError('relay_unavailable', 503, 'Could not allocate a tunnel name. Try again.');
  });

  // Verified custom domains ride in the signed ticket; the relay serves exactly this set.
  const hosts = (await getDb()
    .select({ hostname: customDomains.hostname })
    .from(customDomains)
    .where(and(eq(customDomains.tunnelId, row.id), eq(customDomains.status, 'active')))
    .limit(MAX_CUSTOM_HOSTS_PER_TUNNEL)).map((d) => d.hostname);

  const now = Math.floor(Date.now() / 1000);
  return {
    ticket: signTicket(
      { v: 1, sub: userId, tid: row.id, name: row.name, tok: tokenId, max: maxTunnels, ...(hosts.length ? { hosts } : {}), iat: now, exp: now + TICKET_TTL_SECONDS },
      signingKey(),
    ),
    connectUrl: env.relayConnectUrl,
    publicUrl: tunnelUrl(row.name),
    name: row.name,
  };
}

export interface TunnelView {
  id: string;
  name: string;
  /** Active custom domains routed to this tunnel. */
  domains: string[];
  url: string;
  /** null when the relay could not be asked: the state is unknown, not offline. */
  online: boolean | null;
  ephemeral: boolean;
  lastOnlineAt: string | null;
  requests: number | null;
}

export async function listTunnelViews(userId: string): Promise<{ tunnels: TunnelView[]; relayReachable: boolean }> {
  const rows = await getDb().select().from(tunnels).where(eq(tunnels.userId, userId)).orderBy(desc(tunnels.lastOnlineAt));
  let live: Map<string, { requests: number }> | null = null;
  try {
    live = new Map((await listRelaySessions(userId)).map((s) => [s.tunnelId, { requests: s.requests }]));
  } catch (error) {
    if (!(error instanceof RelayUnavailableError)) throw error;
  }
  const domainRows = await getDb()
    .select({ tunnelId: customDomains.tunnelId, hostname: customDomains.hostname })
    .from(customDomains)
    .where(and(eq(customDomains.userId, userId), eq(customDomains.status, 'active')));
  return {
    relayReachable: live !== null,
    tunnels: rows.map((row) => ({
      id: row.id,
      domains: domainRows.filter((d) => d.tunnelId === row.id).map((d) => d.hostname),
      name: row.name,
      url: tunnelUrl(row.name),
      online: live ? live.has(row.id) : null,
      ephemeral: row.ephemeral,
      lastOnlineAt: row.lastOnlineAt?.toISOString() ?? null,
      requests: live?.get(row.id)?.requests ?? null,
    })),
  };
}

/**
 * Releases one of the caller's names and closes its live tunnel. Returns false when the caller owns no
 * tunnel by that name (which is also the answer for another account's tunnel: no existence oracle).
 */
export async function releaseTunnel(userId: string, name: string): Promise<{ released: boolean; sessionsClosed: number | null }> {
  const rows = await getDb()
    .delete(tunnels)
    .where(and(eq(tunnels.userId, userId), eq(tunnels.name, name.trim().toLowerCase())))
    .returning({ id: tunnels.id });
  const row = rows[0];
  if (!row) return { released: false, sessionsClosed: 0 };
  return { released: true, sessionsClosed: await killRelaySessions({ tunnelId: row.id }, 'released') };
}
