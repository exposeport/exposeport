import { randomBytes, randomUUID } from 'node:crypto';
import { promises as dnsPromises } from 'node:dns';
import { and, count, desc, eq, lt, ne, or, sql } from 'drizzle-orm';
import { checkCustomHostname, MAX_CUSTOM_HOSTS_PER_TUNNEL } from '@exposeport/protocol';
import { getDb } from '@/db';
import { accountFlags, customDomains, tunnels, type CustomDomainRow } from '@/db/schema';
import { env } from '@/env';
import { setRelayHosts } from './relay-client';
import { TunnelError } from './tunnels';

/** TXT record that proves control of a hostname: `_exposeport.<hostname>` = `exposeport-verify=<token>`. */
export const VERIFY_RECORD_PREFIX = '_exposeport';
export const verifyRecordName = (hostname: string): string => `${VERIFY_RECORD_PREFIX}.${hostname}`;
export const verifyRecordValue = (token: string): string => `exposeport-verify=${token}`;

/** An active domain is switched off after this many failed daily re-checks in a row. */
const MAX_FAILED_RECHECKS = 3;

/** DNS lookups, injectable so tests do not depend on real DNS. */
export interface Resolver {
  txt(name: string): Promise<string[]>;
  addresses(name: string): Promise<string[]>;
}

const missing = (error: unknown): boolean =>
  ['ENOTFOUND', 'ENODATA'].includes((error as NodeJS.ErrnoException)?.code ?? '');

/** Bounded lookups: a nameserver that does not answer costs about 4 seconds, not the system default. */
const dns = new dnsPromises.Resolver({ timeout: 2000, tries: 2 });

export const systemResolver: Resolver = {
  async txt(name) {
    try {
      return (await dns.resolveTxt(name)).map((chunks) => chunks.join(''));
    } catch (error) {
      if (missing(error)) return [];
      throw error;
    }
  },
  async addresses(name) {
    const found = await Promise.all([dns.resolve4(name), dns.resolve6(name)].map((p) => p.catch((error: unknown) => {
      if (missing(error)) return [] as string[];
      throw error;
    })));
    return found.flat();
  },
};

export interface DomainView {
  id: string;
  hostname: string;
  tunnelName: string;
  status: 'pending' | 'active' | 'failed';
  /** What to publish in DNS. */
  records: { type: 'CNAME' | 'TXT'; name: string; value: string }[];
  lastCheckAt: string | null;
  lastError: string | null;
  verifiedAt: string | null;
}

const targetFor = (tunnelName: string): string => `${tunnelName}.${env.tunnelBaseDomain}`;

function toView(row: CustomDomainRow, tunnelName: string): DomainView {
  return {
    id: row.id,
    hostname: row.hostname,
    tunnelName,
    status: row.status as DomainView['status'],
    records: [
      { type: 'CNAME', name: row.hostname, value: targetFor(tunnelName) },
      { type: 'TXT', name: verifyRecordName(row.hostname), value: verifyRecordValue(row.verifyToken) },
    ],
    lastCheckAt: row.lastCheckAt?.toISOString() ?? null,
    lastError: row.lastError,
    verifiedAt: row.verifiedAt?.toISOString() ?? null,
  };
}

export async function listDomainViews(userId: string): Promise<DomainView[]> {
  const rows = await getDb()
    .select({ domain: customDomains, tunnelName: tunnels.name })
    .from(customDomains)
    .innerJoin(tunnels, eq(tunnels.id, customDomains.tunnelId))
    .where(eq(customDomains.userId, userId))
    .orderBy(desc(customDomains.createdAt));
  return rows.map((r) => toView(r.domain, r.tunnelName));
}

/**
 * Starts attaching a hostname to one of the caller's reserved tunnel names. The domain stays `pending`
 * (and routes nothing) until `verifyDomain` sees the DNS records.
 */
export async function addDomain(userId: string, hostnameInput: string, tunnelNameInput: string): Promise<DomainView> {
  const check = checkCustomHostname(hostnameInput, env.tunnelBaseDomain);
  if (!check.ok) throw new TunnelError('domain_invalid', 400, check.message);
  const appHost = new URL(env.appOrigin).hostname;
  if (check.hostname === appHost || check.hostname.endsWith(`.${appHost}`)) {
    throw new TunnelError('domain_invalid', 400, 'That domain cannot be used.');
  }
  const tunnelName = String(tunnelNameInput ?? '').trim().toLowerCase();

  return getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${userId}, 0))`);
    const [flag] = await tx.select().from(accountFlags).where(eq(accountFlags.userId, userId));
    if (flag?.bannedAt) throw new TunnelError('account_suspended', 403, 'This account is suspended.');

    const [tunnel] = await tx.select().from(tunnels).where(and(eq(tunnels.userId, userId), eq(tunnels.name, tunnelName)));
    if (!tunnel) throw new TunnelError('not_found', 404, `You have no tunnel name "${tunnelName}". Reserve it first.`);
    if (tunnel.ephemeral) {
      throw new TunnelError('domain_invalid', 400, 'Custom domains need a reserved name, not a temporary one. Reserve the name first.');
    }

    const [mine] = await tx.select({ n: count() }).from(customDomains).where(eq(customDomains.userId, userId));
    if ((mine?.n ?? 0) >= env.maxCustomDomains) {
      throw new TunnelError('domain_limit', 409, `You have ${env.maxCustomDomains} custom domains, which is the maximum. Remove one first.`);
    }
    const [onTunnel] = await tx.select({ n: count() }).from(customDomains).where(eq(customDomains.tunnelId, tunnel.id));
    if ((onTunnel?.n ?? 0) >= MAX_CUSTOM_HOSTS_PER_TUNNEL) {
      throw new TunnelError('domain_limit', 409, `A tunnel can have at most ${MAX_CUSTOM_HOSTS_PER_TUNNEL} custom domains.`);
    }
    const [created] = await tx
      .insert(customDomains)
      .values({ id: randomUUID(), userId, tunnelId: tunnel.id, hostname: check.hostname, verifyToken: randomBytes(16).toString('hex') })
      .onConflictDoNothing({ target: [customDomains.userId, customDomains.hostname] })
      .returning();
    if (!created) throw new TunnelError('domain_taken', 409, `You already added ${check.hostname}.`);
    return toView(created, tunnel.name);
  });
}

/** Active hostnames of a tunnel, pushed to the relay so changes apply without waiting for a refresh. */
async function syncRelayHosts(tunnelId: string): Promise<number | null> {
  const hosts = (await getDb()
    .select({ hostname: customDomains.hostname })
    .from(customDomains)
    .where(and(eq(customDomains.tunnelId, tunnelId), eq(customDomains.status, 'active')))
    .limit(MAX_CUSTOM_HOSTS_PER_TUNNEL)).map((d) => d.hostname);
  return setRelayHosts(tunnelId, hosts);
}

export interface VerifyResult {
  domain: DomainView;
  /** null: the relay could not be told right now; the change applies at the tunnel's next ticket refresh (30 minutes at most). */
  relayUpdated: number | null;
}

/**
 * Checks DNS for one domain and updates its status.
 *
 * Active requires both: the TXT record carrying this row's token (proof of control), and the hostname
 * resolving to the same address as its tunnel (so a certificate can be issued and traffic arrives).
 */
async function checkAndStore(row: CustomDomainRow, tunnelName: string, resolver: Resolver): Promise<VerifyResult> {
  const db = getDb();
  let problem: string | null = null;
  try {
    const txt = await resolver.txt(verifyRecordName(row.hostname));
    if (!txt.some((value) => value.trim() === verifyRecordValue(row.verifyToken))) {
      problem = `TXT record ${verifyRecordName(row.hostname)} with value ${verifyRecordValue(row.verifyToken)} was not found.`;
    } else {
      const [mine, target] = await Promise.all([resolver.addresses(row.hostname), resolver.addresses(targetFor(tunnelName))]);
      if (mine.length === 0) {
        problem = `${row.hostname} does not resolve yet. Add a CNAME to ${targetFor(tunnelName)}.`;
      } else if (!mine.some((address) => target.includes(address))) {
        problem = `${row.hostname} points somewhere else. Add a CNAME to ${targetFor(tunnelName)} (DNS only, not proxied).`;
      }
    }
  } catch (error) {
    problem = `DNS lookup failed (${(error as NodeJS.ErrnoException).code ?? 'error'}). Try again shortly.`;
  }

  const now = new Date();
  if (problem === null) {
    const activated = await db.transaction(async (tx) => {
      // One active row per hostname: the partial unique index decides between accounts.
      const [other] = await tx.select({ id: customDomains.id }).from(customDomains)
        .where(and(eq(customDomains.hostname, row.hostname), eq(customDomains.status, 'active'), ne(customDomains.id, row.id)));
      if (other) return null;
      const [updated] = await tx.update(customDomains)
        .set({ status: 'active', lastCheckAt: now, lastError: null, failedChecks: 0, verifiedAt: row.verifiedAt ?? now })
        .where(eq(customDomains.id, row.id)).returning();
      // The owner proved control: other accounts' unverified claims on this hostname are void.
      await tx.delete(customDomains).where(and(eq(customDomains.hostname, row.hostname), ne(customDomains.id, row.id), ne(customDomains.status, 'active')));
      return updated ?? null;
    });
    if (activated) return { domain: toView(activated, tunnelName), relayUpdated: await syncRelayHosts(row.tunnelId) };
    problem = 'This domain is already active on another account. Remove it there first.';
  }

  const wasActive = row.status === 'active';
  const failedChecks = row.failedChecks + 1;
  // A live domain survives short DNS trouble; it is switched off only after repeated failures.
  const status = wasActive && failedChecks < MAX_FAILED_RECHECKS ? 'active' : wasActive ? 'failed' : row.status === 'failed' ? 'failed' : 'pending';
  const [updated] = await db.update(customDomains)
    .set({ status, lastCheckAt: now, lastError: problem, failedChecks })
    .where(eq(customDomains.id, row.id)).returning();
  const relayUpdated = wasActive && status !== 'active' ? await syncRelayHosts(row.tunnelId) : 0;
  return { domain: toView(updated ?? row, tunnelName), relayUpdated };
}

async function loadOwned(userId: string | null, id: string): Promise<{ domain: CustomDomainRow; tunnelName: string } | null> {
  const [found] = await getDb()
    .select({ domain: customDomains, tunnelName: tunnels.name })
    .from(customDomains)
    .innerJoin(tunnels, eq(tunnels.id, customDomains.tunnelId))
    .where(userId === null ? eq(customDomains.id, id) : and(eq(customDomains.id, id), eq(customDomains.userId, userId)));
  return found ?? null;
}

/** Verifies one of the caller's domains now. Null when the caller owns no such domain. */
export async function verifyDomain(userId: string, id: string, resolver: Resolver = systemResolver): Promise<VerifyResult | null> {
  const found = await loadOwned(userId, id);
  return found ? checkAndStore(found.domain, found.tunnelName, resolver) : null;
}

/** Removes one of the caller's domains and stops routing it. */
export async function removeDomain(userId: string, id: string): Promise<{ removed: boolean; relayUpdated: number | null }> {
  const [row] = await getDb().delete(customDomains).where(and(eq(customDomains.id, id), eq(customDomains.userId, userId))).returning();
  if (!row) return { removed: false, relayUpdated: 0 };
  return { removed: true, relayUpdated: row.status === 'active' ? await syncRelayHosts(row.tunnelId) : 0 };
}

// ── Administrator variants: same checks, any account. Call only behind requireAdmin(). ──

export async function adminVerifyDomain(id: string, resolver: Resolver = systemResolver): Promise<VerifyResult | null> {
  const found = await loadOwned(null, id);
  return found ? checkAndStore(found.domain, found.tunnelName, resolver) : null;
}

export async function adminRemoveDomain(id: string): Promise<{ removed: boolean; hostname?: string; relayUpdated: number | null }> {
  const [row] = await getDb().delete(customDomains).where(eq(customDomains.id, id)).returning();
  if (!row) return { removed: false, relayUpdated: 0 };
  return { removed: true, hostname: row.hostname, relayUpdated: row.status === 'active' ? await syncRelayHosts(row.tunnelId) : 0 };
}

/**
 * Background pass: retry pending domains added in the last day (so a new domain goes live without a
 * second click), and re-check active ones once a day.
 */
export async function recheckDomains(resolver: Resolver = systemResolver, limit = 20): Promise<number> {
  const now = Date.now();
  const due = await getDb()
    .select({ domain: customDomains, tunnelName: tunnels.name })
    .from(customDomains)
    .innerJoin(tunnels, eq(tunnels.id, customDomains.tunnelId))
    .where(or(
      and(eq(customDomains.status, 'pending'), sql`${customDomains.createdAt} > ${new Date(now - 24 * 3600_000)}`,
        or(sql`${customDomains.lastCheckAt} is null`, lt(customDomains.lastCheckAt, new Date(now - 5 * 60_000)))),
      and(eq(customDomains.status, 'active'), lt(customDomains.lastCheckAt, new Date(now - 24 * 3600_000))),
    ))
    .limit(limit);
  for (const row of due) await checkAndStore(row.domain, row.tunnelName, resolver);
  return due.length;
}

/**
 * Dynamic configuration for Traefik's HTTP provider: one router per active custom domain, so Traefik
 * requests a certificate for it and forwards it to the relay. Wildcard tunnel names need none of this.
 */
export async function traefikDynamicConfig(): Promise<Record<string, unknown>> {
  const rows = await getDb().select({ id: customDomains.id, hostname: customDomains.hostname })
    .from(customDomains).where(eq(customDomains.status, 'active'));
  const routers: Record<string, unknown> = {};
  for (const row of rows) {
    routers[`xp-domain-${row.id}`] = {
      rule: `Host(\`${row.hostname}\`)`,
      entryPoints: [env.traefikEntryPoint],
      service: env.traefikRelayService,
      tls: { certResolver: env.traefikCertResolver },
    };
  }
  // Traefik rejects an http section with no routers, so an empty set is an empty document.
  return rows.length ? { http: { routers } } : {};
}
