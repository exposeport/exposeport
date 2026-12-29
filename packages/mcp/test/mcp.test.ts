import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONNECT_PATH, generateTicketKeyPair, loadTicketPrivateKey, loadTicketPublicKey, signTicket } from '@exposeport/protocol';
import { createRelay, type Relay } from '@exposeport/relay';
import type { TicketProvider } from '@exposeport/cli';
import { TunnelManager, type ToolResult } from '../src/tools.js';

const BASE = 'tunnel.test';
const keys = generateTicketKeyPair();
let relay: Relay;
let publicPort: number;
let local: Server;
let localPort: number;
let manager: TunnelManager;

const parse = (result: ToolResult): any => JSON.parse(result.content[0]!.text);

function hit(name: string, path: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: publicPort, path, method: 'POST', headers: { host: `${name}.${BASE}` }, agent: false }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode ?? 0));
    });
    req.on('error', reject);
    req.end('{}');
  });
}

beforeAll(async () => {
  relay = createRelay({
    tunnelBaseDomain: BASE, connectHost: '127.0.0.1', publicScheme: 'http', publicPortSuffix: '',
    ticketPublicKey: loadTicketPublicKey(keys.publicKey), mgmtToken: 'm'.repeat(40), siteUrl: 'https://x.test',
    maxStreamsPerTunnel: 50, maxStreamsTotal: 500, maxRequestsPerMinute: 1000, maxRequestBodyBytes: 1 << 20,
    headTimeoutMs: 2000, idleTimeoutMs: 5000, maxWebSocketsPerTunnel: 50, webSocketIdleTimeoutMs: 60_000, maxConnectsPerMinutePerIp: 1000, ticketRefreshGraceMs: 60_000,
    pingIntervalMs: 60_000, interstitial: false, trustProxy: false,
  });
  ({ publicPort } = await relay.listen({ publicPort: 0, mgmtPort: 0, host: '127.0.0.1' }));
  local = createServer((_req, res) => res.writeHead(204).end());
  await new Promise<void>((resolve) => local.listen(0, '127.0.0.1', resolve));
  localPort = (local.address() as AddressInfo).port;

  const privateKey = loadTicketPrivateKey(keys.privateKey);
  const ticketProvider: TicketProvider = async (name) => {
    if (name === 'taken') {
      const { ExposePortError } = await import('@exposeport/cli');
      throw new ExposePortError('name_taken', '"taken" is already taken by another account.', 409);
    }
    const granted = name ?? 'auto-abc123';
    const now = Math.floor(Date.now() / 1000);
    return {
      ticket: signTicket({ v: 1, sub: 'agent', tid: `tid-${granted}`, name: granted, tok: 't', max: 5, iat: now, exp: now + 60 }, privateKey),
      connectUrl: `ws://127.0.0.1:${publicPort}${CONNECT_PATH}`,
      publicUrl: `http://${granted}.${BASE}`,
      name: granted,
    };
  };
  manager = new TunnelManager({ connectOptions: { ticketProvider } });
});

afterAll(async () => {
  await manager.closeAll();
  await relay.close();
  await new Promise<void>((resolve) => local.close(() => resolve()));
});

describe('MCP tunnel tools', () => {
  it('starts a tunnel, shows the webhook that arrived, and stops it', async () => {
    const started = await manager.start({ port: localPort, name: 'hooks' });
    expect(started.isError).toBeUndefined();
    expect(parse(started)).toMatchObject({ name: 'hooks', url: `http://hooks.${BASE}`, forwardsTo: `http://127.0.0.1:${localPort}` });

    expect(await hit('hooks', '/webhooks/stripe')).toBe(204);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const listed = parse(manager.list());
    expect(listed.tunnels).toHaveLength(1);
    expect(listed.tunnels[0]).toMatchObject({ name: 'hooks', state: 'online', requestsSeen: 1 });
    expect(listed.tunnels[0].recentRequests[0]).toMatchObject({ method: 'POST', path: '/webhooks/stripe', status: 204 });

    expect(parse(await manager.stop({ name: 'hooks' }))).toMatchObject({ stopped: 'hooks' });
    expect(await hit('hooks', '/')).toBe(404);
    expect(parse(manager.list()).tunnels).toEqual([]);
  });

  it('reports failures as tool errors with the stable error code', async () => {
    const taken = await manager.start({ port: localPort, name: 'taken' });
    expect(taken.isError).toBe(true);
    expect(parse(taken)).toMatchObject({ error: 'name_taken' });

    const missing = await manager.stop({ name: 'never-started' });
    expect(missing.isError).toBe(true);
    expect(parse(missing)).toMatchObject({ error: 'not_found' });

    const noToken = await new TunnelManager({ connectOptions: { token: undefined } }).start({ port: localPort });
    // Without EXPOSEPORT_TOKEN in the environment this must be an explicit auth error.
    if (!process.env.EXPOSEPORT_TOKEN) expect(parse(noToken)).toMatchObject({ error: 'unauthorized' });
    expect(noToken.isError).toBe(true);
  });

  it('rewrites the Host header when hostHeader is passed to start_tunnel', async () => {
    const seen: string[] = [];
    const target = createServer((req, res) => {
      seen.push(String(req.headers.host));
      res.writeHead(204).end();
    });
    await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', resolve));
    const targetPort = (target.address() as AddressInfo).port;
    try {
      const started = await manager.start({ port: targetPort, name: 'host-header', hostHeader: 'rewrite' });
      expect(started.isError).toBeUndefined();
      expect(await hit('host-header', '/webhooks/stripe')).toBe(204);
      expect(seen).toEqual([`127.0.0.1:${targetPort}`]);
      expect(parse(await manager.stop({ name: 'host-header' }))).toMatchObject({ stopped: 'host-header' });
    } finally {
      await new Promise<void>((resolve) => target.close(() => resolve()));
    }
  });
});
