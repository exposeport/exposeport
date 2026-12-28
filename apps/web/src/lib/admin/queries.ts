import { and, count, desc, eq, gte, ilike, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { accountFlags, adminAuditLog, admins, apiTokens, blockedNames, customDomains, session, tunnels, usageDaily, user } from '@/db/schema';
import { env, tunnelUrl } from '@/env';
import { listRelaySessions, relayHealth, RelayUnavailableError, type RelaySession } from '@/lib/relay-client';

export const ADMIN_PAGE_SIZE = 25;

/** Parses a `?page=` search param into a 1-based page number (invalid → 1). */
export function parsePage(raw: string | string[] | undefined): number {
  const n = parseInt((Array.isArray(raw) ? raw[0] : raw) ?? '1', 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

export const oneParam = (raw: string | string[] | undefined): string => ((Array.isArray(raw) ? raw[0] : raw) ?? '').trim().slice(0, 100);

const like = (q: string): string => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const offset = (page: number): number => (page - 1) * ADMIN_PAGE_SIZE;

/** Live relay sessions, or null when the relay cannot be reached (state unknown, not offline). */
async function liveSessions(userId?: string): Promise<RelaySession[] | null> {
  try {
    return await listRelaySessions(userId);
  } catch (error) {
    if (error instanceof RelayUnavailableError) return null;
    throw error;
  }
}

async function usageSince(days: number, userId?: string) {
  const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const [row] = await getDb()
    .select({
      requests: sql<number>`coalesce(sum(${usageDaily.requests}), 0)`.mapWith(Number),
      bytes: sql<number>`coalesce(sum(${usageDaily.bytesIn} + ${usageDaily.bytesOut}), 0)`.mapWith(Number),
    })
    .from(usageDaily)
    .where(userId ? and(gte(usageDaily.day, since), eq(usageDaily.userId, userId)) : gte(usageDaily.day, since));
  return { requests: row?.requests ?? 0, bytes: row?.bytes ?? 0 };
}

export async function getOverview() {
  const db = getDb();
  const n = async (query: Promise<{ n: number }[]>): Promise<number> => (await query)[0]?.n ?? 0;
  const [users, verified, suspended, adminCount, reserved, temporary, domainsActive, domainsPending, tokens, health, sessions, day, month] =
    await Promise.all([
      n(db.select({ n: count() }).from(user)),
      n(db.select({ n: count() }).from(user).where(eq(user.emailVerified, true))),
      n(db.select({ n: count() }).from(accountFlags).where(isNotNull(accountFlags.bannedAt))),
      n(db.select({ n: count() }).from(admins)),
      n(db.select({ n: count() }).from(tunnels).where(eq(tunnels.ephemeral, false))),
      n(db.select({ n: count() }).from(tunnels).where(eq(tunnels.ephemeral, true))),
      n(db.select({ n: count() }).from(customDomains).where(eq(customDomains.status, 'active'))),
      n(db.select({ n: count() }).from(customDomains).where(eq(customDomains.status, 'pending'))),
      n(db.select({ n: count() }).from(apiTokens).where(isNull(apiTokens.revokedAt))),
      relayHealth(),
      liveSessions(),
      usageSince(1),
      usageSince(30),
    ]);
  return {
    users, verified, suspended, admins: adminCount, reserved, temporary, domainsActive, domainsPending, tokens,
    relay: health,
    online: sessions?.length ?? null,
    onlineAccounts: sessions ? new Set(sessions.map((s) => s.userId)).size : null,
    usageDay: day,
    usageMonth: month,
    limits: { maxOnlineTunnels: env.maxOnlineTunnels, maxReservedNames: env.maxReservedNames, maxCustomDomains: env.maxCustomDomains },
  };
}

export async function listUsers(input: { q: string; page: number; filter?: string }) {
  const db = getDb();
  const conditions = [
    input.q ? or(ilike(user.email, like(input.q)), ilike(user.name, like(input.q)), eq(user.id, input.q)) : undefined,
    input.filter === 'suspended' ? isNotNull(accountFlags.bannedAt) : undefined,
    input.filter === 'admins' ? isNotNull(admins.userId) : undefined,
  ].filter(Boolean);
  const where = conditions.length ? and(...conditions) : undefined;
  const base = () => db.select({ n: count() }).from(user)
    .leftJoin(accountFlags, eq(accountFlags.userId, user.id)).leftJoin(admins, eq(admins.userId, user.id));
  const [total] = await base().where(where);
  const rows = await db
    .select({
      id: user.id, email: user.email, name: user.name, emailVerified: user.emailVerified, createdAt: user.createdAt,
      bannedAt: accountFlags.bannedAt, isAdmin: admins.userId,
      names: sql<number>`(select count(*) from ${tunnels} where ${tunnels.userId} = ${user.id})`.mapWith(Number),
    })
    .from(user)
    .leftJoin(accountFlags, eq(accountFlags.userId, user.id))
    .leftJoin(admins, eq(admins.userId, user.id))
    .where(where)
    .orderBy(desc(user.createdAt))
    .limit(ADMIN_PAGE_SIZE)
    .offset(offset(input.page));
  return { total: total?.n ?? 0, rows: rows.map((r) => ({ ...r, isAdmin: r.isAdmin !== null })) };
}

export async function getUserDetail(userId: string) {
  const db = getDb();
  const [account] = await db.select().from(user).where(eq(user.id, userId));
  if (!account) return null;
  const [[flag], [adminRow], names, tokens, domains, [browserSessions], live, usage] = await Promise.all([
    db.select().from(accountFlags).where(eq(accountFlags.userId, userId)),
    db.select().from(admins).where(eq(admins.userId, userId)),
    db.select().from(tunnels).where(eq(tunnels.userId, userId)).orderBy(desc(tunnels.lastOnlineAt)),
    db.select({ id: apiTokens.id, label: apiTokens.label, hint: apiTokens.hint, createdAt: apiTokens.createdAt, lastUsedAt: apiTokens.lastUsedAt })
      .from(apiTokens).where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt))).orderBy(desc(apiTokens.createdAt)),
    db.select({ id: customDomains.id, hostname: customDomains.hostname, status: customDomains.status, tunnelId: customDomains.tunnelId, lastError: customDomains.lastError })
      .from(customDomains).where(eq(customDomains.userId, userId)),
    db.select({ n: count() }).from(session).where(eq(session.userId, userId)),
    liveSessions(userId),
    usageSince(30, userId),
  ]);
  const onlineIds = live ? new Set(live.map((s) => s.tunnelId)) : null;
  return {
    account: { id: account.id, email: account.email, name: account.name, emailVerified: account.emailVerified, createdAt: account.createdAt },
    bannedAt: flag?.bannedAt ?? null,
    banReason: flag?.reason ?? null,
    maxTunnels: flag?.maxTunnels ?? null,
    isAdmin: Boolean(adminRow),
    names: names.map((t) => ({ id: t.id, name: t.name, url: tunnelUrl(t.name), ephemeral: t.ephemeral, lastOnlineAt: t.lastOnlineAt, online: onlineIds ? onlineIds.has(t.id) : null })),
    tokens,
    domains: domains.map((d) => ({ ...d, tunnelName: names.find((t) => t.id === d.tunnelId)?.name ?? '?' })),
    browserSessions: browserSessions?.n ?? 0,
    relayReachable: live !== null,
    usage,
  };
}

export async function listAllTunnels(input: { q: string; page: number; filter?: string }) {
  const db = getDb();
  const live = await liveSessions();
  const byTunnel = live ? new Map(live.map((s) => [s.tunnelId, s])) : null;
  const conditions = [
    input.q ? or(ilike(tunnels.name, like(input.q)), ilike(user.email, like(input.q))) : undefined,
    input.filter === 'reserved' ? eq(tunnels.ephemeral, false) : undefined,
    input.filter === 'temporary' ? eq(tunnels.ephemeral, true) : undefined,
    // "Online" is answered from the relay's list, fetched once for the page.
    input.filter === 'online' ? inArray(tunnels.id, live?.length ? live.map((s) => s.tunnelId) : ['-']) : undefined,
  ].filter(Boolean);
  const where = conditions.length ? and(...conditions) : undefined;
  const [total] = await db.select({ n: count() }).from(tunnels).innerJoin(user, eq(user.id, tunnels.userId)).where(where);
  const rows = await db
    .select({ id: tunnels.id, name: tunnels.name, ephemeral: tunnels.ephemeral, lastOnlineAt: tunnels.lastOnlineAt, createdAt: tunnels.createdAt, userId: user.id, email: user.email })
    .from(tunnels).innerJoin(user, eq(user.id, tunnels.userId))
    .where(where).orderBy(desc(tunnels.lastOnlineAt)).limit(ADMIN_PAGE_SIZE).offset(offset(input.page));
  return {
    total: total?.n ?? 0,
    relayReachable: live !== null,
    rows: rows.map((r) => {
      const s = byTunnel?.get(r.id);
      return { ...r, url: tunnelUrl(r.name), online: byTunnel ? Boolean(s) : null, requests: s?.requests ?? null, activeStreams: s?.activeStreams ?? null };
    }),
  };
}

export async function listAllDomains(input: { q: string; page: number; filter?: string }) {
  const db = getDb();
  const conditions = [
    input.q ? or(ilike(customDomains.hostname, like(input.q)), ilike(user.email, like(input.q))) : undefined,
    ['pending', 'active', 'failed'].includes(input.filter ?? '') ? eq(customDomains.status, input.filter!) : undefined,
  ].filter(Boolean);
  const where = conditions.length ? and(...conditions) : undefined;
  const from = () => db.select({ n: count() }).from(customDomains).innerJoin(user, eq(user.id, customDomains.userId)).innerJoin(tunnels, eq(tunnels.id, customDomains.tunnelId));
  const [total] = await from().where(where);
  const rows = await db
    .select({
      id: customDomains.id, hostname: customDomains.hostname, status: customDomains.status, lastError: customDomains.lastError,
      lastCheckAt: customDomains.lastCheckAt, createdAt: customDomains.createdAt, tunnelName: tunnels.name, userId: user.id, email: user.email,
    })
    .from(customDomains).innerJoin(user, eq(user.id, customDomains.userId)).innerJoin(tunnels, eq(tunnels.id, customDomains.tunnelId))
    .where(where).orderBy(desc(customDomains.createdAt)).limit(ADMIN_PAGE_SIZE).offset(offset(input.page));
  return { total: total?.n ?? 0, rows };
}

export const listBlockedNames = () => getDb().select().from(blockedNames).orderBy(blockedNames.name);

export async function listAudit(input: { q: string; page: number }) {
  const db = getDb();
  const where = input.q
    ? or(ilike(adminAuditLog.actorEmail, like(input.q)), ilike(adminAuditLog.action, like(input.q)), ilike(adminAuditLog.detail, like(input.q)))
    : undefined;
  const [total] = await db.select({ n: count() }).from(adminAuditLog).where(where);
  const rows = await db.select().from(adminAuditLog).where(where).orderBy(desc(adminAuditLog.createdAt)).limit(ADMIN_PAGE_SIZE).offset(offset(input.page));
  return { total: total?.n ?? 0, rows };
}
