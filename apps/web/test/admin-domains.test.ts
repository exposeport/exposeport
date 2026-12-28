import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadTicketPublicKey, verifyTicket } from '@exposeport/protocol';
import { getDb } from '@/db';
import { adminAuditLog, admins, blockedNames, customDomains, tunnels, user } from '@/db/schema';

// The signed-in user is the only thing faked: guard, routes and database run for real.
const signedIn = vi.hoisted(() => ({ user: null as { id: string; email: string; name: string } | null }));
vi.mock('@/lib/auth', () => ({ getSessionUser: async () => signedIn.user }));

import { POST as adminAction } from '@/app/api/admin/actions/route';
import { GET as traefikConfig } from '@/app/api/internal/traefik/route';
import { grantAdmin, revokeAdmin, suspendUser } from '@/lib/admin/actions';
import { isActiveAdmin } from '@/lib/admin/guard';
import { getUserDetail, listUsers } from '@/lib/admin/queries';
import { addDomain, listDomainViews, removeDomain, verifyDomain, verifyRecordName, verifyRecordValue, type Resolver } from '@/lib/domains';
import { createApiToken } from '@/lib/tokens';
import { grantTunnel, reserveTunnelName } from '@/lib/tunnels';

const run = randomUUID().slice(0, 8);
const userIds: string[] = [];
const ORIGIN = 'https://exposeport.test';

async function makeUser(tag: string, emailVerified = true) {
  const id = `adm-${run}-${tag}`;
  const email = `${id}@example.test`;
  await getDb().insert(user).values({ id, name: tag, email, emailVerified });
  userIds.push(id);
  return { id, email, name: tag };
}
const name = (tag: string): string => `a${run}-${tag}`;
const host = (tag: string): string => `${tag}-${run}.customer.test`;

const action = (body: unknown, headers: Record<string, string> = { origin: ORIGIN }): Promise<Response> =>
  adminAction(new Request(`${ORIGIN}/api/admin/actions`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }));

/** DNS as the test wants it to look. */
function dns(records: { txt?: Record<string, string[]>; a?: Record<string, string[]> }): Resolver {
  return {
    txt: async (n) => records.txt?.[n] ?? [],
    addresses: async (n) => records.a?.[n] ?? [],
  };
}

let root: Awaited<ReturnType<typeof makeUser>>;
let alice: Awaited<ReturnType<typeof makeUser>>;
let bob: Awaited<ReturnType<typeof makeUser>>;

beforeAll(async () => {
  root = await makeUser('root');
  alice = await makeUser('alice');
  bob = await makeUser('bob');
  await getDb().insert(admins).values({ userId: root.id, grantedBy: 'test' });
});

beforeEach(() => {
  signedIn.user = null;
});

afterAll(async () => {
  await getDb().delete(blockedNames).where(eq(blockedNames.createdBy, root.id));
  await getDb().delete(adminAuditLog).where(inArray(adminAuditLog.actorId, userIds));
  if (userIds.length) await getDb().delete(user).where(inArray(user.id, userIds));
});

describe('admin access', () => {
  it('answers 404 to signed-out visitors and to ordinary users, and changes nothing', async () => {
    const body = { action: 'user.suspend', userId: bob.id, reason: 'x' };
    expect((await action(body)).status).toBe(404);
    signedIn.user = alice;
    expect((await action(body)).status).toBe(404);
    expect((await getUserDetail(bob.id))!.bannedAt).toBeNull();
  });

  it("refuses an administrator's API token and cross-origin requests", async () => {
    signedIn.user = root;
    const { token } = await createApiToken(root.id, 'admin-laptop');
    const body = { action: 'user.suspend', userId: bob.id, reason: 'x' };
    expect((await action(body, { origin: ORIGIN, authorization: `Bearer ${token}` })).status).toBe(404);
    expect((await action(body, { origin: 'https://evil.exposeport.test' })).status).toBe(403);
    expect((await action(body, {})).status).toBe(403);
    expect((await getUserDetail(bob.id))!.bannedAt).toBeNull();
    expect((await action({ action: 'no.such' })).status).toBe(400);
  });

  it('stops treating a suspended administrator as one', async () => {
    const second = await makeUser('second');
    await grantAdmin(root, second.id);
    expect(await isActiveAdmin(second.id)).toBe(true);
    await suspendUser(root, second.id, 'test');
    expect(await isActiveAdmin(second.id)).toBe(false);
    signedIn.user = second;
    expect((await action({ action: 'user.unsuspend', userId: second.id })).status).toBe(404);
    await revokeAdmin(root, second.id);
  });

  it('protects against lock-out: no self-suspend, self-delete or self-demotion, and the last admin stays', async () => {
    signedIn.user = root;
    for (const body of [
      { action: 'user.suspend', userId: root.id, reason: 'oops' },
      { action: 'user.delete', userId: root.id },
      { action: 'admin.revoke', userId: root.id },
    ]) {
      const response = await action(body);
      expect(response.status, body.action).toBe(400);
    }
    expect(await isActiveAdmin(root.id)).toBe(true);
    // Unconfirmed accounts cannot be promoted.
    const unverified = await makeUser('unverified', false);
    expect((await action({ action: 'admin.grant', userId: unverified.id })).status).toBe(400);
  });

  it('suspends with a reason, reports the unreachable relay, writes the audit log, and lifts', async () => {
    signedIn.user = root;
    expect((await action({ action: 'user.suspend', userId: bob.id, reason: ' ' })).status).toBe(400);
    const response = await action({ action: 'user.suspend', userId: bob.id, reason: 'phishing page' });
    expect(response.status).toBe(200);
    const result = (await response.json()) as { message: string; sessionsClosed: number | null };
    // No relay listens in tests: the answer must say tunnels were not closed, not imply success.
    expect(result.sessionsClosed).toBeNull();
    expect(result.message).toContain('NOT closed');
    await expect(grantTunnel({ userId: bob.id, tokenId: 't', requestedName: name('bobs') })).rejects.toMatchObject({ code: 'account_suspended' });

    const entries = await getDb().select().from(adminAuditLog).where(eq(adminAuditLog.targetId, bob.id));
    expect(entries.map((e) => e.action)).toContain('user.suspend');
    expect(entries.find((e) => e.action === 'user.suspend')!.detail).toContain('phishing page');
    expect((await listUsers({ q: bob.email, page: 1, filter: 'suspended' })).rows.map((r) => r.id)).toEqual([bob.id]);

    expect((await action({ action: 'user.unsuspend', userId: bob.id })).status).toBe(200);
    await expect(grantTunnel({ userId: bob.id, tokenId: 't', requestedName: name('bobs') })).resolves.toBeTruthy();
  });

  it('disconnect says so when the relay cannot be reached', async () => {
    signedIn.user = root;
    const [row] = await getDb().select().from(tunnels).where(eq(tunnels.name, name('bobs')));
    const response = await action({ action: 'tunnel.disconnect', tunnelId: row!.id });
    expect(response.status).toBe(503);
  });

  it('blocks names, raises one account’s tunnel limit, revokes tokens, releases names, deletes accounts', async () => {
    signedIn.user = root;
    expect((await action({ action: 'name.block', name: name('paypal'), reason: 'brand' })).status).toBe(200);
    await expect(reserveTunnelName(alice.id, name('paypal'))).rejects.toMatchObject({ code: 'name_reserved' });
    expect((await action({ action: 'name.unblock', name: name('paypal') })).status).toBe(200);
    await expect(reserveTunnelName(alice.id, name('paypal'))).resolves.toMatchObject({ name: name('paypal') });

    expect((await action({ action: 'user.set_max_tunnels', userId: alice.id, value: 0 })).status).toBe(400);
    expect((await action({ action: 'user.set_max_tunnels', userId: alice.id, value: 12 })).status).toBe(200);
    const grant = await grantTunnel({ userId: alice.id, tokenId: 't', requestedName: name('paypal') });
    expect(verifyTicket(grant.ticket, loadTicketPublicKey(process.env.TEST_TICKET_PUBLIC_KEY!)).max).toBe(12);
    expect((await action({ action: 'user.set_max_tunnels', userId: alice.id, value: '' })).status).toBe(200);

    const { id: tokenId } = await createApiToken(alice.id, 'ci');
    expect((await action({ action: 'token.revoke', tokenId })).status).toBe(200);
    expect((await action({ action: 'token.revoke', tokenId })).status).toBe(404);

    const [row] = await getDb().select().from(tunnels).where(eq(tunnels.name, name('paypal')));
    expect((await action({ action: 'tunnel.release', tunnelId: row!.id })).status).toBe(200);
    expect(await getDb().select().from(tunnels).where(eq(tunnels.name, name('paypal')))).toHaveLength(0);

    const victim = await makeUser('victim');
    await reserveTunnelName(victim.id, name('gone'));
    expect((await action({ action: 'user.delete', userId: victim.id })).status).toBe(200);
    expect(await getUserDetail(victim.id)).toBeNull();
    expect(await getDb().select().from(tunnels).where(eq(tunnels.name, name('gone')))).toHaveLength(0);
  });
});

describe('long-term name reservation', () => {
  it('reserves without a tunnel, is idempotent, and refuses names held by others', async () => {
    expect(await reserveTunnelName(alice.id, name('Keep'))).toEqual({ name: name('keep'), url: `https://${name('keep')}.exposeport.test` });
    await expect(reserveTunnelName(alice.id, name('keep'))).resolves.toBeTruthy();
    const [row] = await getDb().select().from(tunnels).where(eq(tunnels.name, name('keep')));
    expect(row).toMatchObject({ userId: alice.id, ephemeral: false, lastOnlineAt: null });
    await expect(reserveTunnelName(bob.id, name('keep'))).rejects.toMatchObject({ code: 'name_taken', status: 409 });
    await expect(reserveTunnelName(bob.id, 'admin')).rejects.toMatchObject({ status: 400 });
  });

  it('turns a temporary name into a kept one', async () => {
    const temp = await grantTunnel({ userId: alice.id, tokenId: 't' });
    await reserveTunnelName(alice.id, temp.name);
    const [row] = await getDb().select().from(tunnels).where(eq(tunnels.name, temp.name));
    expect(row!.ephemeral).toBe(false);
  });
});

describe('custom domains', () => {
  const good = (hostname: string, token: string, tunnel: string): Resolver =>
    dns({
      txt: { [verifyRecordName(hostname)]: [verifyRecordValue(token)] },
      a: { [hostname]: ['203.0.113.7'], [`${tunnel}.exposeport.test`]: ['203.0.113.7'] },
    });
  const tokenOf = async (id: string) => (await getDb().select().from(customDomains).where(eq(customDomains.id, id)))[0]!.verifyToken;

  it('validates the hostname and the target tunnel', async () => {
    await reserveTunnelName(alice.id, name('shop'));
    for (const bad of ['not a host', 'localhost', `x.exposeport.test`, 'exposeport.test', 'a.b.exposeport.test']) {
      await expect(addDomain(alice.id, bad, name('shop')), bad).rejects.toMatchObject({ code: 'domain_invalid' });
    }
    await expect(addDomain(alice.id, host('a'), name('keep-missing'))).rejects.toMatchObject({ code: 'not_found' });
    await expect(addDomain(bob.id, host('a'), name('shop'))).rejects.toMatchObject({ code: 'not_found' });
    const temp = await grantTunnel({ userId: bob.id, tokenId: 't' });
    await expect(addDomain(bob.id, host('a'), temp.name)).rejects.toMatchObject({ code: 'domain_invalid' });
  });

  it('routes nothing until DNS proves control, then puts the domain in the ticket', async () => {
    const domain = await addDomain(alice.id, host('App').toUpperCase(), name('shop'));
    expect(domain).toMatchObject({ hostname: host('app'), status: 'pending' });
    expect(domain.records).toEqual([
      { type: 'CNAME', name: host('app'), value: `${name('shop')}.exposeport.test` },
      { type: 'TXT', name: `_exposeport.${host('app')}`, value: expect.stringMatching(/^exposeport-verify=[0-9a-f]{32}$/) },
    ]);
    const hostsInTicket = async () =>
      verifyTicket((await grantTunnel({ userId: alice.id, tokenId: 't', requestedName: name('shop') })).ticket, loadTicketPublicKey(process.env.TEST_TICKET_PUBLIC_KEY!)).hosts;
    expect(await hostsInTicket()).toBeUndefined();

    // No records, wrong token, right token but pointing elsewhere: all stay pending with a reason.
    const token = await tokenOf(domain.id);
    for (const resolver of [
      dns({}),
      dns({ txt: { [verifyRecordName(host('app'))]: ['exposeport-verify=wrong'] }, a: { [host('app')]: ['203.0.113.7'], [`${name('shop')}.exposeport.test`]: ['203.0.113.7'] } }),
      dns({ txt: { [verifyRecordName(host('app'))]: [verifyRecordValue(token)] }, a: { [host('app')]: ['198.51.100.1'], [`${name('shop')}.exposeport.test`]: ['203.0.113.7'] } }),
    ]) {
      const result = await verifyDomain(alice.id, domain.id, resolver);
      expect(result!.domain.status).toBe('pending');
      expect(result!.domain.lastError).toBeTruthy();
    }
    expect(await hostsInTicket()).toBeUndefined();

    const verified = await verifyDomain(alice.id, domain.id, good(host('app'), token, name('shop')));
    expect(verified!.domain).toMatchObject({ status: 'active', lastError: null });
    // The relay is unreachable in tests: reported as null, and the ticket carries the host anyway.
    expect(verified!.relayUpdated).toBeNull();
    expect(await hostsInTicket()).toEqual([host('app')]);
    expect((await listDomainViews(alice.id)).map((d) => d.hostname)).toContain(host('app'));
  });

  it('keeps accounts apart: no verifying or removing another account’s domain', async () => {
    const [mine] = await listDomainViews(alice.id);
    expect(await verifyDomain(bob.id, mine!.id, dns({}))).toBeNull();
    expect((await removeDomain(bob.id, mine!.id)).removed).toBe(false);
    expect((await listDomainViews(bob.id))).toHaveLength(0);
  });

  it('lets only the account that controls DNS activate a contested hostname', async () => {
    await reserveTunnelName(bob.id, name('bobshop'));
    const squat = await addDomain(bob.id, host('contested'), name('bobshop'));
    const real = await addDomain(alice.id, host('contested'), name('shop'));
    // Bob cannot activate with Alice's token published.
    const aliceDns = good(host('contested'), await tokenOf(real.id), name('shop'));
    expect((await verifyDomain(bob.id, squat.id, aliceDns))!.domain.status).toBe('pending');
    expect((await verifyDomain(alice.id, real.id, aliceDns))!.domain.status).toBe('active');
    // Alice proved control: Bob's unverified claim is gone, and a new one cannot go active either.
    expect(await listDomainViews(bob.id)).toHaveLength(0);
    const again = await addDomain(bob.id, host('contested'), name('bobshop'));
    const both = dns({
      txt: { [verifyRecordName(host('contested'))]: [verifyRecordValue(await tokenOf(again.id))] },
      a: { [host('contested')]: ['203.0.113.7'], [`${name('bobshop')}.exposeport.test`]: ['203.0.113.7'] },
    });
    const refused = await verifyDomain(bob.id, again.id, both);
    expect(refused!.domain.status).toBe('pending');
    expect(refused!.domain.lastError).toContain('another account');
    await removeDomain(bob.id, again.id);
  });

  it('enforces the per-account limit and removes cleanly', async () => {
    const third = await addDomain(alice.id, host('third'), name('shop'));
    await expect(addDomain(alice.id, host('fourth'), name('shop'))).rejects.toMatchObject({ code: 'domain_limit', status: 409 });
    await expect(addDomain(alice.id, host('third'), name('shop'))).rejects.toMatchObject({ status: 409 });
    expect((await removeDomain(alice.id, third.id)).removed).toBe(true);
    expect((await removeDomain(alice.id, third.id)).removed).toBe(false);
  });

  it('serves the proxy configuration only with the provider token, and only active domains', async () => {
    const get = (authorization?: string) =>
      traefikConfig(new Request(`${ORIGIN}/api/internal/traefik`, { headers: authorization ? { authorization } : {} }));
    delete process.env.TRAEFIK_PROVIDER_TOKEN;
    expect((await get('Bearer anything')).status).toBe(404);
    process.env.TRAEFIK_PROVIDER_TOKEN = 'p'.repeat(40);
    expect((await get()).status).toBe(404);
    expect((await get(`Bearer ${'q'.repeat(40)}`)).status).toBe(404);
    const response = await get(`Bearer ${'p'.repeat(40)}`);
    expect(response.status).toBe(200);
    const config = (await response.json()) as { http: { routers: Record<string, { rule: string; service: string; tls: { certResolver: string } }> } };
    const rules = Object.values(config.http.routers).map((r) => r.rule);
    expect(rules).toContain(`Host(\`${host('app')}\`)`);
    expect(rules).toContain(`Host(\`${host('contested')}\`)`);
    expect(rules.some((r) => r.includes(host('third')))).toBe(false);
    expect(Object.values(config.http.routers)[0]).toMatchObject({ service: 'exposeport-relay@docker', tls: { certResolver: 'letsencrypt' } });
  });

  it('releasing the tunnel name removes its domains', async () => {
    signedIn.user = root;
    const [row] = await getDb().select().from(tunnels).where(eq(tunnels.name, name('shop')));
    expect((await action({ action: 'tunnel.release', tunnelId: row!.id })).status).toBe(200);
    expect(await listDomainViews(alice.id)).toHaveLength(0);
  });
});
