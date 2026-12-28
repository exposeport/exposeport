import { randomUUID } from 'node:crypto';
import { and, count, eq, isNull, sql } from 'drizzle-orm';
import { TUNNEL_NAME_RE } from '@exposeport/protocol';
import { getDb } from '@/db';
import { accountFlags, adminAuditLog, admins, apiTokens, blockedNames, session, tunnels, user } from '@/db/schema';
import { adminRemoveDomain, adminVerifyDomain } from '@/lib/domains';
import { killRelaySessions } from '@/lib/relay-client';
import { reserveTunnelName } from '@/lib/tunnels';
import type { AdminActor } from './guard';

/** A refused administrative action, with a message that is safe to show the administrator. */
export class AdminError extends Error {
  constructor(public readonly code: string, public readonly status: number, message: string) {
    super(message);
    this.name = 'AdminError';
  }
}

export interface ActionResult {
  message: string;
  /**
   * Live tunnels closed on the relay. `null` means the relay could not be reached: the change is saved,
   * but running tunnels stay up until their next ticket refresh is refused (up to 30 minutes).
   */
  sessionsClosed?: number | null;
}

async function audit(actor: AdminActor, action: string, targetType: string, targetId: string, detail?: string): Promise<void> {
  await getDb().insert(adminAuditLog).values({
    id: randomUUID(), actorId: actor.id, actorEmail: actor.email, action, targetType, targetId, detail: detail?.slice(0, 500) ?? null,
  });
}

async function loadUser(userId: string): Promise<{ id: string; email: string }> {
  const [row] = await getDb().select({ id: user.id, email: user.email }).from(user).where(eq(user.id, userId));
  if (!row) throw new AdminError('not_found', 404, 'No such user.');
  return row;
}

const notSelf = (actor: AdminActor, userId: string, what: string): void => {
  if (actor.id === userId) throw new AdminError('forbidden', 400, `You cannot ${what} your own account.`);
};

/** For the audit log: what actually happened on the relay. */
const relayOutcome = (closed: number | null): string =>
  closed === null ? 'relay unreachable, live tunnels not closed' : `${closed} live tunnel(s) closed`;

const closedNote = (closed: number | null): string =>
  closed === null
    ? ' The relay could not be reached, so running tunnels were NOT closed right now; they end within 30 minutes.'
    : closed > 0 ? ` Closed ${closed} live tunnel${closed === 1 ? '' : 's'}.` : '';

export async function suspendUser(actor: AdminActor, userId: string, reason: string): Promise<ActionResult> {
  notSelf(actor, userId, 'suspend');
  const target = await loadUser(userId);
  const why = reason.trim().slice(0, 300);
  if (!why) throw new AdminError('bad_request', 400, 'Give a reason for the suspension.');
  await getDb().insert(accountFlags).values({ userId, bannedAt: new Date(), reason: why })
    .onConflictDoUpdate({ target: accountFlags.userId, set: { bannedAt: new Date(), reason: why } });
  const sessionsClosed = await killRelaySessions({ userId }, 'suspended');
  await audit(actor, 'user.suspend', 'user', userId, `${target.email}: ${why} (${relayOutcome(sessionsClosed)})`);
  return { message: `${target.email} is suspended.${closedNote(sessionsClosed)}`, sessionsClosed };
}

export async function liftSuspension(actor: AdminActor, userId: string): Promise<ActionResult> {
  const target = await loadUser(userId);
  await getDb().update(accountFlags).set({ bannedAt: null, reason: null }).where(eq(accountFlags.userId, userId));
  await audit(actor, 'user.unsuspend', 'user', userId, target.email);
  return { message: `Suspension lifted for ${target.email}.` };
}

/**
 * Deletes an account with its names, tokens and domains. The names become free for anyone at once,
 * which is why abuse cases should be suspended instead.
 */
export async function deleteUser(actor: AdminActor, userId: string): Promise<ActionResult> {
  notSelf(actor, userId, 'delete');
  const target = await loadUser(userId);
  const [isAdmin] = await getDb().select().from(admins).where(eq(admins.userId, userId));
  if (isAdmin) throw new AdminError('forbidden', 400, 'Remove this account from the administrators first.');
  await getDb().delete(user).where(eq(user.id, userId));
  const sessionsClosed = await killRelaySessions({ userId }, 'deleted');
  await audit(actor, 'user.delete', 'user', userId, `${target.email} (${relayOutcome(sessionsClosed)})`);
  return { message: `${target.email} was deleted.${closedNote(sessionsClosed)}`, sessionsClosed };
}

export async function signOutUser(actor: AdminActor, userId: string): Promise<ActionResult> {
  const target = await loadUser(userId);
  const removed = await getDb().delete(session).where(eq(session.userId, userId)).returning({ id: session.id });
  await audit(actor, 'user.sign_out', 'user', userId, target.email);
  return { message: `Ended ${removed.length} browser session${removed.length === 1 ? '' : 's'} of ${target.email}. API tokens are not affected.` };
}

export async function setMaxTunnels(actor: AdminActor, userId: string, value: number | null): Promise<ActionResult> {
  const target = await loadUser(userId);
  if (value !== null && (!Number.isInteger(value) || value < 1 || value > 100)) {
    throw new AdminError('bad_request', 400, 'The tunnel limit must be a whole number from 1 to 100, or empty for the plan default.');
  }
  await getDb().insert(accountFlags).values({ userId, maxTunnels: value })
    .onConflictDoUpdate({ target: accountFlags.userId, set: { maxTunnels: value } });
  await audit(actor, 'user.set_max_tunnels', 'user', userId, `${target.email}: ${value ?? 'plan default'}`);
  return { message: `Concurrent tunnel limit for ${target.email} is now ${value ?? 'the plan default'}. It applies to new connections.` };
}

export async function grantAdmin(actor: AdminActor, userId: string): Promise<ActionResult> {
  const target = await loadUser(userId);
  const [verified] = await getDb().select({ ok: user.emailVerified }).from(user).where(eq(user.id, userId));
  if (!verified?.ok) throw new AdminError('bad_request', 400, 'Only accounts with a confirmed email address can be administrators.');
  await getDb().insert(admins).values({ userId, grantedBy: actor.id }).onConflictDoNothing();
  await audit(actor, 'admin.grant', 'user', userId, target.email);
  return { message: `${target.email} is now an administrator.` };
}

export async function revokeAdmin(actor: AdminActor, userId: string): Promise<ActionResult> {
  notSelf(actor, userId, 'remove administrator access from');
  const target = await loadUser(userId);
  await getDb().transaction(async (tx) => {
    // Serialise admin changes so two removals cannot both pass the "not the last one" check.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('exposeport:admins', 0))`);
    const [total] = await tx.select({ n: count() }).from(admins);
    if ((total?.n ?? 0) <= 1) throw new AdminError('forbidden', 400, 'This is the last administrator.');
    await tx.delete(admins).where(eq(admins.userId, userId));
  });
  await audit(actor, 'admin.revoke', 'user', userId, target.email);
  return { message: `${target.email} is no longer an administrator.` };
}

export async function adminReserveName(actor: AdminActor, userId: string, name: string): Promise<ActionResult> {
  const target = await loadUser(userId);
  const reserved = await reserveTunnelName(userId, name);
  await audit(actor, 'tunnel.reserve', 'user', userId, `${reserved.name} for ${target.email}`);
  return { message: `Reserved ${reserved.name} for ${target.email}.` };
}

export async function adminReleaseTunnel(actor: AdminActor, tunnelId: string): Promise<ActionResult> {
  const [row] = await getDb().delete(tunnels).where(eq(tunnels.id, tunnelId)).returning();
  if (!row) throw new AdminError('not_found', 404, 'No such tunnel name.');
  const sessionsClosed = await killRelaySessions({ tunnelId }, 'released');
  await audit(actor, 'tunnel.release', 'tunnel', tunnelId, `${row.name} (${relayOutcome(sessionsClosed)})`);
  return { message: `Released ${row.name}. Anyone can claim it now.${closedNote(sessionsClosed)}`, sessionsClosed };
}

export async function adminDisconnectTunnel(actor: AdminActor, tunnelId: string): Promise<ActionResult> {
  const [row] = await getDb().select().from(tunnels).where(eq(tunnels.id, tunnelId));
  if (!row) throw new AdminError('not_found', 404, 'No such tunnel name.');
  const sessionsClosed = await killRelaySessions({ tunnelId }, 'disconnected');
  await audit(actor, sessionsClosed === null ? 'tunnel.disconnect_failed' : 'tunnel.disconnect', 'tunnel', tunnelId, `${row.name} (${relayOutcome(sessionsClosed)})`);
  if (sessionsClosed === null) throw new AdminError('relay_unavailable', 503, 'The relay could not be reached, so the tunnel was not disconnected.');
  return {
    message: sessionsClosed ? `Disconnected ${row.name}. Its owner keeps the name and can start it again.` : `${row.name} was not online.`,
    sessionsClosed,
  };
}

export async function adminRevokeToken(actor: AdminActor, tokenId: string): Promise<ActionResult> {
  const [row] = await getDb().update(apiTokens).set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.id, tokenId), isNull(apiTokens.revokedAt))).returning({ label: apiTokens.label, userId: apiTokens.userId });
  if (!row) throw new AdminError('not_found', 404, 'No such active token.');
  const sessionsClosed = await killRelaySessions({ tokenId }, 'revoked');
  await audit(actor, 'token.revoke', 'token', tokenId, `"${row.label}" of user ${row.userId} (${relayOutcome(sessionsClosed)})`);
  return { message: `Token "${row.label}" revoked.${closedNote(sessionsClosed)}`, sessionsClosed };
}

export async function blockName(actor: AdminActor, nameInput: string, reason: string): Promise<ActionResult> {
  const name = nameInput.trim().toLowerCase();
  if (!TUNNEL_NAME_RE.test(name)) throw new AdminError('bad_request', 400, 'Enter a tunnel name: 3 to 40 lower-case letters, digits or hyphens.');
  await getDb().insert(blockedNames).values({ name, reason: reason.trim().slice(0, 300) || null, createdBy: actor.id })
    .onConflictDoUpdate({ target: blockedNames.name, set: { reason: reason.trim().slice(0, 300) || null } });
  const [holder] = await getDb().select({ id: tunnels.id }).from(tunnels).where(eq(tunnels.name, name));
  await audit(actor, 'name.block', 'name', name, reason.trim().slice(0, 300));
  return {
    message: holder
      ? `"${name}" is blocked for new claims. An account already holds it: release it from Tunnels if it should go.`
      : `"${name}" is blocked.`,
  };
}

export async function unblockName(actor: AdminActor, name: string): Promise<ActionResult> {
  const removed = await getDb().delete(blockedNames).where(eq(blockedNames.name, name.trim().toLowerCase())).returning();
  if (!removed.length) throw new AdminError('not_found', 404, 'That name is not blocked.');
  await audit(actor, 'name.unblock', 'name', name);
  return { message: `"${name}" can be claimed again.` };
}

export async function verifyDomainAsAdmin(actor: AdminActor, domainId: string): Promise<ActionResult> {
  const result = await adminVerifyDomain(domainId);
  if (!result) throw new AdminError('not_found', 404, 'No such domain.');
  await audit(actor, 'domain.verify', 'domain', domainId, `${result.domain.hostname}: ${result.domain.status}`);
  return { message: result.domain.status === 'active' ? `${result.domain.hostname} is active.` : `${result.domain.hostname}: ${result.domain.lastError ?? result.domain.status}` };
}

export async function removeDomainAsAdmin(actor: AdminActor, domainId: string): Promise<ActionResult> {
  const result = await adminRemoveDomain(domainId);
  if (!result.removed) throw new AdminError('not_found', 404, 'No such domain.');
  await audit(actor, 'domain.remove', 'domain', domainId, `${result.hostname}${result.relayUpdated === null ? ' (relay unreachable, still served until the next refresh)' : ''}`);
  return {
    message: `Removed ${result.hostname}.${result.relayUpdated === null ? ' The relay could not be reached; it may keep serving the domain for up to 30 minutes.' : ''}`,
  };
}
