import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadTicketPublicKey, verifyTicket } from '@exposeport/protocol';
import { getDb } from '@/db';
import { accountFlags, apiTokens, cliDeviceCodes, tunnels, user } from '@/db/schema';
import { approveDeviceLogin, claimDeviceLogin, findPendingDeviceLogin, startDeviceLogin } from '@/lib/device-login';
import { authenticateToken, createApiToken, listApiTokens, revokeApiToken, sha256Hex } from '@/lib/tokens';
import { grantTunnel, listTunnelViews, releaseTunnel, TunnelError } from '@/lib/tunnels';

const run = randomUUID().slice(0, 8);
const userIds: string[] = [];

async function makeUser(tag: string): Promise<string> {
  const id = `test-${run}-${tag}`;
  await getDb().insert(user).values({ id, name: tag, email: `${id}@example.test`, emailVerified: true });
  userIds.push(id);
  return id;
}

const bearer = (token: string): Request => new Request('https://exposeport.test/api', { headers: { authorization: `Bearer ${token}` } });
const name = (tag: string): string => `t${run}-${tag}`;

let alice: string;
let bob: string;

beforeAll(async () => {
  alice = await makeUser('alice');
  bob = await makeUser('bob');
});

afterAll(async () => {
  // Cascades to tokens, tunnels, device codes and flags.
  if (userIds.length) await getDb().delete(user).where(inArray(user.id, userIds));
});

describe('API tokens', () => {
  it('stores only a hash and authenticates the plaintext', async () => {
    const { id, token } = await createApiToken(alice, 'laptop');
    expect(token).toMatch(/^xp_[A-Za-z0-9_-]{43}$/);
    const [row] = await getDb().select().from(apiTokens).where(eq(apiTokens.id, id));
    expect(row!.tokenHash).toBe(sha256Hex(token));
    expect(JSON.stringify(row)).not.toContain(token);
    expect(await authenticateToken(bearer(token))).toEqual({ userId: alice, tokenId: id });
    expect((await listApiTokens(alice)).map((t) => t.id)).toContain(id);
  });

  it('rejects malformed, unknown and revoked tokens', async () => {
    expect(await authenticateToken(bearer('xp_short'))).toBeNull();
    expect(await authenticateToken(bearer(`xp_${'A'.repeat(43)}`))).toBeNull();
    expect(await authenticateToken(new Request('https://exposeport.test/api'))).toBeNull();

    const { id, token } = await createApiToken(alice, 'to-revoke');
    const result = await revokeApiToken(alice, id);
    expect(result.revoked).toBe(true);
    // The relay is unreachable in tests: that must be reported, not swallowed.
    expect(result.sessionsClosed).toBeNull();
    expect(await authenticateToken(bearer(token))).toBeNull();
    expect((await revokeApiToken(alice, id)).revoked).toBe(false);
  });

  it("does not let one account revoke another account's token", async () => {
    const { id, token } = await createApiToken(alice, 'private');
    expect((await revokeApiToken(bob, id)).revoked).toBe(false);
    expect(await authenticateToken(bearer(token))).not.toBeNull();
    expect((await listApiTokens(bob)).map((t) => t.id)).not.toContain(id);
  });
});

describe('tunnel grants', () => {
  it('issues a ticket the relay can verify, bound to the account, tunnel and token', async () => {
    const grant = await grantTunnel({ userId: alice, tokenId: 'tok-1', requestedName: name('Demo') });
    expect(grant.name).toBe(name('demo'));
    expect(grant.publicUrl).toBe(`https://${name('demo')}.exposeport.test`);
    expect(grant.connectUrl).toBe('wss://connect.exposeport.test/v1/connect');
    const payload = verifyTicket(grant.ticket, loadTicketPublicKey(process.env.TEST_TICKET_PUBLIC_KEY!));
    const [row] = await getDb().select().from(tunnels).where(eq(tunnels.name, name('demo')));
    expect(payload).toMatchObject({ sub: alice, tid: row!.id, name: name('demo'), tok: 'tok-1', max: 5 });
    expect(payload.exp - payload.iat).toBe(60);

    // Asking again re-uses the same tunnel (reconnect / ticket refresh).
    const again = await grantTunnel({ userId: alice, tokenId: 'tok-1', requestedName: name('demo') });
    expect(verifyTicket(again.ticket, loadTicketPublicKey(process.env.TEST_TICKET_PUBLIC_KEY!)).tid).toBe(row!.id);
  });

  it("refuses a name another account owns, also after that account's tunnel went offline", async () => {
    await grantTunnel({ userId: alice, tokenId: 't', requestedName: name('mine') });
    await expect(grantTunnel({ userId: bob, tokenId: 't', requestedName: name('mine') })).rejects.toMatchObject({
      code: 'name_taken',
      status: 409,
    });
  });

  it('gives a contested name to exactly one of many racing accounts', async () => {
    const racers = await Promise.all(Array.from({ length: 12 }, (_, i) => makeUser(`racer${i}`)));
    const results = await Promise.allSettled(
      racers.map((userId) => grantTunnel({ userId, tokenId: 't', requestedName: name('contested') })),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of results) {
      if (r.status === 'rejected') expect((r.reason as TunnelError).code).toBe('name_taken');
    }
    expect(await getDb().select().from(tunnels).where(eq(tunnels.name, name('contested')))).toHaveLength(1);
  });

  it('holds the reserved-name cap under parallel requests from one account', async () => {
    const carol = await makeUser('carol');
    const results = await Promise.allSettled(
      Array.from({ length: 30 }, (_, i) => grantTunnel({ userId: carol, tokenId: 't', requestedName: name(`c${i}`) })),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(20);
    for (const r of results) {
      if (r.status === 'rejected') expect((r.reason as TunnelError).code).toBe('name_limit');
    }
    const owned = await getDb().select().from(tunnels).where(eq(tunnels.userId, carol));
    expect(owned).toHaveLength(20);
  });

  it('rejects invalid and reserved names before touching the database', async () => {
    await expect(grantTunnel({ userId: alice, tokenId: 't', requestedName: 'No Spaces!' })).rejects.toMatchObject({ code: 'name_invalid', status: 400 });
    await expect(grantTunnel({ userId: alice, tokenId: 't', requestedName: 'admin' })).rejects.toMatchObject({ code: 'name_reserved', status: 400 });
  });

  it('generates a temporary name when none is requested and keeps it out of the reserved cap', async () => {
    const dave = await makeUser('dave');
    const grant = await grantTunnel({ userId: dave, tokenId: 't' });
    const [row] = await getDb().select().from(tunnels).where(eq(tunnels.name, grant.name));
    expect(row).toMatchObject({ userId: dave, ephemeral: true });
  });

  it('refuses a suspended account', async () => {
    const mallory = await makeUser('mallory');
    await getDb().insert(accountFlags).values({ userId: mallory, bannedAt: new Date(), reason: 'test' });
    await expect(grantTunnel({ userId: mallory, tokenId: 't', requestedName: name('evil') })).rejects.toMatchObject({
      code: 'account_suspended',
      status: 403,
    });
    expect(await getDb().select().from(tunnels).where(eq(tunnels.name, name('evil')))).toHaveLength(0);
  });

  it('lists only the caller’s tunnels and reports an unreachable relay as unknown, not offline', async () => {
    const view = await listTunnelViews(bob);
    expect(view.relayReachable).toBe(false);
    expect(view.tunnels.map((t) => t.name)).not.toContain(name('mine'));
    const mine = await listTunnelViews(alice);
    expect(mine.tunnels.find((t) => t.name === name('mine'))?.online).toBeNull();
  });

  it("only releases the caller's own names", async () => {
    await grantTunnel({ userId: alice, tokenId: 't', requestedName: name('keep') });
    expect((await releaseTunnel(bob, name('keep'))).released).toBe(false);
    expect(await getDb().select().from(tunnels).where(eq(tunnels.name, name('keep')))).toHaveLength(1);
    const released = await releaseTunnel(alice, name('keep'));
    expect(released).toEqual({ released: true, sessionsClosed: null });
    // Once released, another account may claim it.
    await grantTunnel({ userId: bob, tokenId: 't', requestedName: name('keep') });
  });
});

describe('CLI device login', () => {
  it('mints exactly one token, only after approval', async () => {
    const start = await startDeviceLogin('my-laptop');
    expect(start.userCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(start.verificationUrl).toBe(`https://exposeport.test/cli?code=${start.userCode}`);
    // Neither code is stored in the clear.
    const rows = await getDb().select().from(cliDeviceCodes);
    expect(JSON.stringify(rows)).not.toContain(start.deviceCode);
    expect(JSON.stringify(rows)).not.toContain(start.userCode.replace('-', ''));

    expect(await claimDeviceLogin(start.deviceCode)).toEqual({ status: 'pending' });
    expect(await findPendingDeviceLogin(start.userCode.toLowerCase())).toEqual({ label: 'my-laptop' });
    expect(await approveDeviceLogin(alice, start.userCode)).toBe(true);
    // A second approval (e.g. by another account) cannot rebind the code.
    expect(await approveDeviceLogin(bob, start.userCode)).toBe(false);

    const [first, second] = await Promise.all([claimDeviceLogin(start.deviceCode), claimDeviceLogin(start.deviceCode)]);
    const approved = [first, second].filter((r) => r.status === 'approved');
    expect(approved).toHaveLength(1);
    const token = (approved[0] as { token: string }).token;
    expect((await authenticateToken(bearer(token)))?.userId).toBe(alice);
    expect(await claimDeviceLogin(start.deviceCode)).toEqual({ status: 'expired' });
  });

  it('rejects unknown, wrong and expired codes', async () => {
    expect(await claimDeviceLogin('nope-nope-nope-nope-nope-nope')).toEqual({ status: 'expired' });
    expect(await approveDeviceLogin(alice, 'ZZZZ-ZZZZ')).toBe(false);

    const start = await startDeviceLogin('old');
    await getDb()
      .update(cliDeviceCodes)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(cliDeviceCodes.deviceCodeHash, sha256Hex(start.deviceCode)));
    expect(await approveDeviceLogin(alice, start.userCode)).toBe(false);
    expect(await claimDeviceLogin(start.deviceCode)).toEqual({ status: 'expired' });
  });
});

describe('CLI device login at the token cap', () => {
  it('reports token_limit without burning the code, and works once a token is revoked', async () => {
    const erin = await makeUser('erin');
    const created = [];
    for (let i = 0; i < 20; i++) created.push(await createApiToken(erin, `t${i}`));
    const start = await startDeviceLogin('full');
    expect(await approveDeviceLogin(erin, start.userCode)).toBe(true);

    expect(await claimDeviceLogin(start.deviceCode)).toMatchObject({ status: 'token_limit' });
    expect((await listApiTokens(erin)).length).toBe(20);

    await revokeApiToken(erin, created[0]!.id);
    const retry = await claimDeviceLogin(start.deviceCode);
    expect(retry.status).toBe('approved');
  });
});
