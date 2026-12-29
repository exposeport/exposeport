import { createHash, randomBytes } from 'node:crypto';
import { createServer, request, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket, { WebSocketServer } from 'ws';
import {
  CONNECT_PATH,
  encodeJsonFrame,
  FrameType,
  generateTicketKeyPair,
  loadTicketPrivateKey,
  loadTicketPublicKey,
  signTicket,
  SUBPROTOCOL,
  type TicketPayload,
} from '@exposeport/protocol';
import { createRelay, type Relay, type RelayConfig } from '@exposeport/relay';
import { connect, ExposePortError, Inspector, type TicketProvider, type Tunnel } from '../src/index.js';

const BASE = 'tunnel.test';
const MGMT_TOKEN = 'm'.repeat(40);
const keys = generateTicketKeyPair();
const privateKey = loadTicketPrivateKey(keys.privateKey);

let relay: Relay;
let publicPort: number;
let mgmtPort: number;
let local: Server;
let localPort: number;
const tunnels: Tunnel[] = [];

function relayConfig(over: Partial<RelayConfig> = {}): RelayConfig {
  return {
    tunnelBaseDomain: BASE,
    connectHost: '127.0.0.1',
    publicScheme: 'http',
    publicPortSuffix: '',
    ticketPublicKey: loadTicketPublicKey(keys.publicKey),
    mgmtToken: MGMT_TOKEN,
    siteUrl: 'https://exposeport.test',
    maxStreamsPerTunnel: 200,
    maxStreamsTotal: 2000,
    maxRequestsPerMinute: 10_000,
    maxRequestBodyBytes: 8 * 1024 * 1024,
    headTimeoutMs: 2000,
    idleTimeoutMs: 5000,
    maxWebSocketsPerTunnel: 50,
    webSocketIdleTimeoutMs: 60_000,
    maxConnectsPerMinutePerIp: 1000,
    ticketRefreshGraceMs: 60_000,
    pingIntervalMs: 60_000,
    interstitial: false,
    trustProxy: false,
    ...over,
  };
}

async function startRelay(over: Partial<RelayConfig> = {}): Promise<void> {
  relay = createRelay(relayConfig(over));
  ({ publicPort, mgmtPort } = await relay.listen({ publicPort: 0, mgmtPort: 0, host: '127.0.0.1' }));
}

function ticketFor(user: string, name: string, over: Partial<TicketPayload> = {}): string {
  const now = Math.floor(Date.now() / 1000);
  return signTicket(
    { v: 1, sub: user, tid: `tid-${name}`, name, tok: `tok-${user}`, max: 5, iat: now, exp: now + 60, ...over },
    privateKey,
  );
}

const provider = (user: string, over: Partial<TicketPayload> = {}): TicketProvider =>
  async (name) => {
    const granted = name ?? `auto-${randomBytes(3).toString('hex')}`;
    return {
      ticket: ticketFor(user, granted, over),
      connectUrl: `ws://127.0.0.1:${publicPort}${CONNECT_PATH}`,
      publicUrl: `http://${granted}.${BASE}`,
      name: granted,
    };
  };

async function open(user: string, name: string | undefined, over: Partial<TicketPayload> = {}, port = localPort): Promise<Tunnel> {
  const tunnel = await connect({ port, name, ticketProvider: provider(user, over) });
  tunnels.push(tunnel);
  return tunnel;
}

interface Reply {
  status: number;
  headers: IncomingMessage['headers'];
  body: Buffer;
}

function via(name: string, path = '/', init: { method?: string; body?: Buffer | string; headers?: Record<string, string>; host?: string } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port: publicPort,
        path,
        method: init.method ?? 'GET',
        headers: { host: init.host ?? `${name}.${BASE}`, ...init.headers },
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    req.end(init.body);
  });
}

async function mgmt(path: string, init: { method?: string; body?: unknown; token?: string | null } = {}): Promise<{ status: number; json: any }> {
  const response = await fetch(`http://127.0.0.1:${mgmtPort}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      ...(init.token === null ? {} : { authorization: `Bearer ${init.token ?? MGMT_TOKEN}` }),
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  return { status: response.status, json: await response.json() };
}

/** Raw handshake against the relay, returning the HTTP rejection or the open socket. */
function rawConnect(ticket: string | null, protocols: string[] = [SUBPROTOCOL]): Promise<{ status: number; body: any } | { ws: WebSocket }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${publicPort}${CONNECT_PATH}`, protocols, {
      headers: ticket ? { authorization: `Bearer ${ticket}` } : {},
    });
    ws.on('open', () => resolve({ ws }));
    ws.on('unexpected-response', (_req, res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString()) }));
    });
    ws.on('error', reject);
  });
}

const until = async (check: () => boolean, ms = 3000): Promise<void> => {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

beforeEach(async () => {
  await startRelay();
  local = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      if (req.url === '/big') {
        res.writeHead(200, { 'content-type': 'application/octet-stream' });
        const block = Buffer.alloc(64 * 1024, 7);
        let sent = 0;
        const write = (): void => {
          while (sent < 48) {
            sent++;
            if (!res.write(block)) return void res.once('drain', write);
          }
          res.end();
        };
        return write();
      }
      if (req.url === '/hang') return; // never answers
      if (req.url === '/cookies') {
        res.writeHead(201, [['Set-Cookie', 'a=1'], ['Set-Cookie', 'b=2'], ['X-Robots-Tag', 'all']]);
        return res.end('ok');
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        method: req.method,
        url: req.url,
        headers: req.headers,
        rawHeaders: req.rawHeaders,
        bodyLength: body.length,
        bodySha: createHash('sha256').update(body).digest('hex'),
      }));
    });
  });
  await new Promise<void>((resolve) => local.listen(0, '127.0.0.1', resolve));
  localPort = (local.address() as AddressInfo).port;
});

afterEach(async () => {
  await Promise.all(tunnels.splice(0).map((t) => t.close()));
  await relay.close();
  local.closeAllConnections();
  await new Promise<void>((resolve) => local.close(() => resolve()));
});

describe('request forwarding', () => {
  it('carries a request and its response through the tunnel', async () => {
    const tunnel = await open('alice', 'demo');
    expect(tunnel.url).toBe(`http://demo.${BASE}`);
    const events: number[] = [];
    tunnel.on('request', (e) => events.push(e.status));

    const reply = await via('demo', '/hooks/stripe?x=1', {
      method: 'POST',
      body: '{"hello":"world"}',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '6.6.6.6', connection: 'close' },
    });
    expect(reply.status).toBe(200);
    const echoed = JSON.parse(reply.body.toString());
    expect(echoed.method).toBe('POST');
    expect(echoed.url).toBe('/hooks/stripe?x=1');
    expect(echoed.bodyLength).toBe(17);
    expect(echoed.headers['content-type']).toBe('application/json');
    expect(echoed.headers['x-forwarded-host']).toBe(`demo.${BASE}`);
    expect(echoed.headers['x-forwarded-proto']).toBe('http');
    // A caller cannot spoof its address: the relay replaces X-Forwarded-For.
    expect(echoed.headers['x-forwarded-for']).toBe('127.0.0.1');
    expect(reply.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(reply.headers['x-exposeport-error']).toBeUndefined();
    await until(() => events.length === 1);
    expect(events).toEqual([200]);
  });

  it('streams large bodies in both directions intact', async () => {
    await open('alice', 'demo');
    const upload = randomBytes(3 * 1024 * 1024);
    const up = await via('demo', '/upload', { method: 'PUT', body: upload });
    const echoed = JSON.parse(up.body.toString());
    expect(echoed.bodyLength).toBe(upload.length);
    expect(echoed.bodySha).toBe(createHash('sha256').update(upload).digest('hex'));

    const down = await via('demo', '/big');
    expect(down.body.length).toBe(48 * 64 * 1024);
    expect(down.body.every((b) => b === 7)).toBe(true);
  });

  it('preserves repeated response headers and forces noindex', async () => {
    await open('alice', 'demo');
    const reply = await via('demo', '/cookies');
    expect(reply.status).toBe(201);
    expect(reply.headers['set-cookie']).toEqual(['a=1', 'b=2']);
    expect(reply.headers['x-robots-tag']).toBe('noindex, nofollow');
  });

  it('handles many concurrent requests on one tunnel', async () => {
    await open('alice', 'demo');
    const replies = await Promise.all(Array.from({ length: 50 }, (_, i) => via('demo', `/n/${i}`)));
    expect(replies.map((r) => JSON.parse(r.body.toString()).url)).toEqual(Array.from({ length: 50 }, (_, i) => `/n/${i}`));
  });
});

describe('explicit failures', () => {
  it('answers 404 for an offline tunnel and for hosts that are not tunnels', async () => {
    const offline = await via('nobody');
    expect(offline.status).toBe(404);
    expect(offline.headers['x-exposeport-error']).toBe('tunnel_offline');
    for (const host of [`a.b.${BASE}`, BASE, 'evil.example.com', `demo.${BASE}.evil.net`]) {
      const reply = await via('x', '/', { host });
      expect(reply.status).toBe(404);
      expect(reply.headers['x-exposeport-error']).toBe('unknown_host');
    }
  });

  it('answers 502 when nothing listens on the local port', async () => {
    const dead = createServer();
    await new Promise<void>((resolve) => dead.listen(0, '127.0.0.1', resolve));
    const deadPort = (dead.address() as AddressInfo).port;
    await new Promise<void>((resolve) => dead.close(() => resolve()));

    await open('alice', 'demo', {}, deadPort);
    const reply = await via('demo', '/', { headers: { accept: 'text/html' } });
    expect(reply.status).toBe(502);
    expect(reply.headers['x-exposeport-error']).toBe('local_unreachable');
    expect(reply.body.toString()).toContain('Local service unreachable');
  });

  it('answers 504 when the local service never responds', async () => {
    await relay.close();
    await startRelay({ headTimeoutMs: 150 });
    await open('alice', 'demo');
    const reply = await via('demo', '/hang');
    expect(reply.status).toBe(504);
    expect(reply.headers['x-exposeport-error']).toBe('tunnel_timeout');
  });

  it('rejects oversized request bodies and rate-limits a flooded tunnel', async () => {
    await relay.close();
    await startRelay({ maxRequestBodyBytes: 1024, maxRequestsPerMinute: 3 });
    await open('alice', 'demo');
    const big = await via('demo', '/', { method: 'POST', body: Buffer.alloc(4096) });
    expect(big.status).toBe(413);
    expect(big.headers['x-exposeport-error']).toBe('request_too_large');
    // The oversized request was refused before it counted, so three more are allowed.
    for (let i = 0; i < 3; i++) expect((await via('demo')).status).toBe(200);
    const limited = await via('demo');
    expect(limited.status).toBe(429);
    expect(limited.headers['x-exposeport-error']).toBe('tunnel_rate_limited');
  });

  it('never serves management routes on the public listener', async () => {
    await open('alice', 'demo');
    for (const host of [`demo.${BASE}`, '127.0.0.1', BASE]) {
      const reply = await via('demo', '/internal/sessions', { host, headers: { authorization: `Bearer ${MGMT_TOKEN}` } });
      expect(reply.body.toString()).not.toContain('sessionId');
    }
  });
});

describe('authentication', () => {
  it('rejects missing, forged, expired and reserved-name tickets', async () => {
    expect(await rawConnect(null)).toMatchObject({ status: 401, body: { error: 'unauthorized' } });

    const otherKey = loadTicketPrivateKey(generateTicketKeyPair().privateKey);
    const now = Math.floor(Date.now() / 1000);
    const forged = signTicket({ v: 1, sub: 'eve', tid: 't', name: 'demo', tok: 'k', max: 5, iat: now, exp: now + 60 }, otherKey);
    expect(await rawConnect(forged)).toMatchObject({ status: 401, body: { error: 'ticket_invalid' } });

    const expired = ticketFor('alice', 'demo', { iat: now - 300, exp: now - 200 });
    expect(await rawConnect(expired)).toMatchObject({ status: 401, body: { error: 'ticket_expired' } });

    expect(await rawConnect(ticketFor('alice', 'admin'))).toMatchObject({ status: 401, body: { error: 'ticket_invalid' } });
    expect(relay.sessions()).toEqual([]);
  });

  it('rejects a client that speaks another protocol version', async () => {
    const reply = await rawConnect(ticketFor('alice', 'demo'), ['exposeport.v2']);
    expect(reply).toMatchObject({ status: 426, body: { error: 'unsupported_protocol' } });
    expect((reply as { body: { message: string } }).body.message).toContain('v2');
  });

  it('surfaces a handshake rejection as a typed error', async () => {
    const bad: TicketProvider = async () => ({
      ticket: 'not.aticket',
      connectUrl: `ws://127.0.0.1:${publicPort}${CONNECT_PATH}`,
      publicUrl: 'http://x',
      name: 'demo',
    });
    await expect(connect({ port: localPort, ticketProvider: bad })).rejects.toMatchObject({
      name: 'ExposePortError',
      code: 'ticket_invalid',
      status: 401,
    });
  });
});

describe('concurrency limit', () => {
  it('allows five tunnels and rejects the sixth, per account', async () => {
    for (let i = 1; i <= 5; i++) await open('alice', `alice-${i}`);
    await expect(open('alice', 'alice-6')).rejects.toMatchObject({ code: 'tunnel_limit', status: 429 });
    // Another account is unaffected.
    await open('bob', 'bob-1');
    expect(relay.sessions().length).toBe(6);
    // Freeing one slot makes room again.
    await tunnels[0]!.close();
    await until(() => relay.sessions().length === 5);
    await open('alice', 'alice-6');
  });

  it('holds the limit when connections race', async () => {
    const results = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => open('carol', `carol-${i}`)));
    expect(results.filter((r) => r.status === 'fulfilled').length).toBe(5);
    for (const r of results) {
      if (r.status === 'rejected') expect((r.reason as ExposePortError).code).toBe('tunnel_limit');
    }
    expect(relay.sessions().filter((s) => s.userId === 'carol').length).toBe(5);
  });
});

describe('reconnect and takeover', () => {
  it('a second connection for the same tunnel takes over without using a second slot', async () => {
    const first = await open('alice', 'demo', { max: 1 }, localPort);
    let closedWith: ExposePortError | undefined;
    first.on('close', (e) => (closedWith = e));

    const second = await open('alice', 'demo', { max: 1 });
    await until(() => closedWith !== undefined);
    expect(closedWith?.code).toBe('replaced');
    expect(first.online).toBe(false);
    expect(relay.sessions().length).toBe(1);
    expect(second.online).toBe(true);
    expect((await via('demo')).status).toBe(200);
  });

  it('comes back at the same URL after the connection drops', async () => {
    const tunnel = await open('alice', undefined);
    const url = tunnel.url;
    let reconnected = false;
    tunnel.on('reconnect', () => (reconnected = true));

    // Simulate a network drop from the relay side (abnormal close, not a final code).
    await relay.close();
    relay = createRelay(relayConfig());
    await relay.listen({ publicPort, mgmtPort: 0, host: '127.0.0.1' }).then((p) => (mgmtPort = p.mgmtPort));

    await until(() => reconnected, 8000);
    expect(tunnel.url).toBe(url);
    expect((await via(tunnel.name)).status).toBe(200);
  });

  it('fails in-flight requests with 502 when the client goes away', async () => {
    const tunnel = await open('alice', 'demo');
    const pending = via('demo', '/hang');
    await until(() => relay.sessions()[0]?.activeStreams === 1);
    await tunnel.close();
    const reply = await pending;
    expect(reply.status).toBe(502);
    expect(reply.headers['x-exposeport-error']).toBe('tunnel_disconnected');
  });
});

describe('revocation and ticket refresh', () => {
  it('requires the management token', async () => {
    expect((await mgmt('/internal/sessions', { token: null })).status).toBe(401);
    expect((await mgmt('/internal/sessions', { token: 'wrong' })).status).toBe(401);
    expect((await mgmt('/internal/kill', { method: 'POST', body: { userId: 'alice' }, token: 'wrong' })).status).toBe(401);
    expect((await mgmt('/internal/health')).json.ok).toBe(true);
  });

  it('kill closes matching tunnels for good and leaves others alone', async () => {
    const alice = await open('alice', 'demo');
    await open('bob', 'other');
    let closedWith: ExposePortError | undefined;
    alice.on('close', (e) => (closedWith = e));

    expect((await mgmt('/internal/kill', { method: 'POST', body: {} })).status).toBe(400);
    const killed = await mgmt('/internal/kill', { method: 'POST', body: { tokenId: 'tok-alice' } });
    expect(killed.json).toEqual({ killed: 1 });

    await until(() => closedWith !== undefined);
    expect(closedWith?.code).toBe('unauthorized');
    // A killed tunnel must not reconnect by itself.
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(relay.sessions().map((s) => s.name)).toEqual(['other']);
    expect((await via('demo')).status).toBe(404);
  });

  it('serves a tunnel on the custom domains its ticket lists, and only those', async () => {
    const viaHost = (hostname: string) => via('-', '/hello', { host: hostname });
    const ws = (await rawConnect(ticketFor('alice', 'demo', { hosts: ['app.customer.test'] }))) as { ws: WebSocket };
    expect(relay.sessions()[0]?.hosts).toEqual(['app.customer.test']);
    // The relay now routes that host to the session (no local server behind this raw socket, so the
    // request is accepted and waits); an unlisted domain is an unknown host.
    expect((await viaHost('other.customer.test')).status).toBe(404);
    expect((await viaHost('other.customer.test')).headers['x-exposeport-error']).toBe('unknown_host');

    // The control plane can change the set at once, and a ticket can never claim relay-owned names.
    expect((await mgmt('/internal/hosts', { method: 'POST', body: { tunnelId: 'tid-demo', hosts: ['new.customer.test', `x.${BASE}`, `connect.${BASE}`] } })).json)
      .toEqual({ updated: 1 });
    expect(relay.sessions()[0]?.hosts).toEqual(['new.customer.test']);
    expect((await mgmt('/internal/hosts', { method: 'POST', body: { tunnelId: 'tid-demo' } })).status).toBe(400);

    ws.ws.terminate();
    await until(() => relay.sessions().length === 0);
    expect((await viaHost('new.customer.test')).status).toBe(404);
  });

  it('keeps a custom domain working when the tunnel reconnects and takes over', async () => {
    const first = await open('alice', 'demo', { hosts: ['shop.customer.test'] });
    const second = await open('alice', 'demo', { hosts: ['shop.customer.test'] });
    // The first session is closed by the takeover; its cleanup must not unmap the host the second now owns.
    await until(() => relay.sessions().length === 1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect((await via('-', '/echo', { host: 'shop.customer.test' })).status).toBe(200);
    await second.close();
    await first.close().catch(() => {});
    await until(() => relay.sessions().length === 0);
    expect((await via('-', '/', { host: 'shop.customer.test' })).status).toBe(404);
  });

  it('answers requests on a custom domain through the real client', async () => {
    const tunnel = await open('alice', 'demo', { hosts: ['shop.customer.test'] });
    const response = await via('-', '/echo?x=1', { host: 'shop.customer.test' });
    expect(response.status).toBe(200);
    expect((await via('-', '/', { host: 'nobody.customer.test' })).status).toBe(404);
    await tunnel.close();
  });

  it('tells the client why the control plane closed its tunnel', async () => {
    for (const [reason, code] of [['released', 'tunnel_released'], ['suspended', 'account_suspended'], ['revoked', 'unauthorized']] as const) {
      const tunnel = await open('alice', `why-${reason}`);
      let closedWith: ExposePortError | undefined;
      tunnel.on('close', (e) => (closedWith = e));
      await mgmt('/internal/kill', { method: 'POST', body: { tunnelId: `tid-why-${reason}`, reason } });
      await until(() => closedWith !== undefined);
      expect(closedWith?.code).toBe(code);
      expect(tunnel.online).toBe(false);
    }
  });

  it('refuses tickets issued before a kill, so a revoked client cannot reconnect with a stale one', async () => {
    await open('alice', 'demo');
    // Fetched before the revocation, still inside its 60-second lifetime.
    const stale = ticketFor('alice', 'demo');
    await mgmt('/internal/kill', { method: 'POST', body: { tokenId: 'tok-alice' } });
    await until(() => relay.sessions().length === 0);

    expect(await rawConnect(stale)).toMatchObject({ status: 401, body: { error: 'ticket_expired' } });
    expect(relay.sessions()).toEqual([]);
    // Another account, and a different token of the same account, are unaffected.
    const other = (await rawConnect(ticketFor('bob', 'other'))) as { ws: WebSocket };
    const sameUserOtherToken = (await rawConnect(ticketFor('alice', 'second', { tok: 'tok-alice-2' }))) as { ws: WebSocket };
    expect(relay.sessions().map((s) => s.name).sort()).toEqual(['other', 'second']);
    // A stale ticket cannot refresh a live session either.
    await mgmt('/internal/kill', { method: 'POST', body: { tunnelId: 'tid-never-online' } });
    const messages: any[] = [];
    other.ws.on('message', (data, isBinary) => { if (!isBinary) messages.push(JSON.parse(data.toString())); });
    other.ws.send(JSON.stringify({ type: 'refresh', ticket: ticketFor('bob', 'other') }));
    await until(() => messages.some((m) => m.type === 'refreshed'));
    // A ticket the control plane issues after the kill is accepted again.
    const now = Math.floor(Date.now() / 1000);
    const fresh = (await rawConnect(ticketFor('alice', 'demo', { iat: now + 8, exp: now + 68 }))) as { ws: WebSocket };
    expect(relay.sessions().map((s) => s.name).sort()).toEqual(['demo', 'other', 'second']);
    for (const c of [other, sameUserOtherToken, fresh]) c.ws.terminate();
  });

  it('drops a session that stops refreshing and keeps one that refreshes', async () => {
    const silent = await connect({ port: localPort, name: 'silent', ticketProvider: provider('alice'), reconnect: false });
    tunnels.push(silent);
    const fresh = await connect({ port: localPort, name: 'fresh', ticketProvider: provider('alice'), refreshIntervalMs: 50 });
    tunnels.push(fresh);
    const before = relay.sessions().find((s) => s.name === 'fresh')!.lastRefreshAt;
    await until(() => relay.sessions().find((s) => s.name === 'fresh')!.lastRefreshAt > before);

    // Jump past the grace window measured from each session's last refresh.
    const silentSession = relay.sessions().find((s) => s.name === 'silent')!;
    relay.sweep(silentSession.lastRefreshAt + 60_001);
    await until(() => !silent.online);
    expect(relay.sessions().map((s) => s.name)).toEqual(['fresh']);
  });

  it('a refresh ticket for another tunnel does not extend the session', async () => {
    const result = (await rawConnect(ticketFor('alice', 'demo'))) as { ws: WebSocket };
    const messages: any[] = [];
    result.ws.on('message', (data, isBinary) => {
      if (!isBinary) messages.push(JSON.parse(data.toString()));
    });
    const before = relay.sessions()[0]!.lastRefreshAt;
    await new Promise((resolve) => setTimeout(resolve, 5));
    result.ws.send(JSON.stringify({ type: 'refresh', ticket: ticketFor('mallory', 'demo') }));
    await until(() => messages.some((m) => m.type === 'error'));
    expect(relay.sessions()[0]!.lastRefreshAt).toBe(before);
    result.ws.send(JSON.stringify({ type: 'refresh', ticket: ticketFor('alice', 'demo') }));
    await until(() => messages.some((m) => m.type === 'refreshed'));
    expect(relay.sessions()[0]!.lastRefreshAt).toBeGreaterThan(before);
    result.ws.terminate();
  });

  it('closes a client that breaks the protocol', async () => {
    const result = (await rawConnect(ticketFor('alice', 'demo'))) as { ws: WebSocket };
    const closed = new Promise<number>((resolve) => result.ws.on('close', (code) => resolve(code)));
    result.ws.send(Buffer.from([99, 0, 0, 0, 1]), { binary: true });
    expect(await closed).toBe(4003);
    expect(relay.sessions()).toEqual([]);
  });

  it('reports usage once through drain', async () => {
    await open('alice', 'demo');
    await via('demo', '/', { method: 'POST', body: 'hello' });
    const first = await mgmt('/internal/usage/drain', { method: 'POST' });
    expect(first.json.users).toHaveLength(1);
    expect(first.json.users[0]).toMatchObject({ userId: 'alice', requests: 1, bytesIn: 5 });
    expect(first.json.users[0].bytesOut).toBeGreaterThan(0);
    expect((await mgmt('/internal/usage/drain', { method: 'POST' })).json.users).toEqual([]);
  });
});

describe('heartbeat liveness', () => {
  it('treats incoming frames as alive and drops only after 3 consecutive missed pings', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${publicPort}${CONNECT_PATH}`, [SUBPROTOCOL], {
      headers: { authorization: `Bearer ${ticketFor('alice', 'heartbeat')}` },
      autoPong: false,
    });
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    const closed = new Promise<{ code: number; reason: string }>((resolve) =>
      ws.once('close', (code, reason) => resolve({ code, reason: reason.toString() })),
    );

    // Wait for `ready` so the session is registered.
    await until(() => relay.sessions().length === 1);

    // Miss two pings, then send a binary frame (no pong): liveness must reset.
    relay.sweep();
    relay.sweep();
    relay.sweep();
    expect(relay.sessions()).toHaveLength(1);

    ws.send(encodeJsonFrame(FrameType.RESET, 999, { code: 'client_aborted', message: 'gone' }), { binary: true });
    await new Promise((resolve) => setTimeout(resolve, 25));

    // A full new window of missed pings is allowed before the relay drops the socket.
    relay.sweep(); // sets alive = false, missedPings = 0
    relay.sweep(); // missedPings = 1
    relay.sweep(); // missedPings = 2
    expect(relay.sessions()).toHaveLength(1);

    relay.sweep(); // missedPings = 3 -> close
    expect(await closed).toEqual({ code: 1011, reason: 'no heartbeat' });
    expect(relay.sessions()).toHaveLength(0);
  });
});

describe('interstitial', () => {
  it('is shown to browsers only, when enabled', async () => {
    await relay.close();
    await startRelay({ interstitial: true });
    await open('alice', 'demo');
    const browser = { accept: 'text/html', 'user-agent': 'Mozilla/5.0' };
    const first = await via('demo', '/', { headers: browser });
    expect(first.headers['x-exposeport-interstitial']).toBe('1');
    const accepted = await via('demo', '/', { headers: { ...browser, cookie: 'xp_tunnel_ok=1' } });
    expect(accepted.headers['x-exposeport-interstitial']).toBeUndefined();
    // Webhooks and API clients are never interrupted.
    const webhook = await via('demo', '/', { method: 'POST', body: '{}', headers: { 'user-agent': 'Stripe/1.0' } });
    expect(webhook.status).toBe(200);
    expect(webhook.headers['x-exposeport-interstitial']).toBeUndefined();
  });
});

describe('WebSocket passthrough', () => {
  let wsServer: WebSocketServer;
  const seen: { url?: string; headers: IncomingMessage['headers'] }[] = [];
  const serverSockets: WebSocket[] = [];

  beforeEach(() => {
    seen.length = 0;
    serverSockets.length = 0;
    wsServer = new WebSocketServer({
      noServer: true,
      perMessageDeflate: true,
      handleProtocols: (offered) => (offered.has('chat.v2') ? 'chat.v2' : false),
    });
    local.on('upgrade', (req, socket, head) => {
      if (req.url === '/refuse') {
        const body = 'no sockets here';
        return void socket.end(`HTTP/1.1 403 Forbidden\r\nX-Reason: test\r\nContent-Length: ${body.length}\r\n\r\n${body}`);
      }
      if (req.url === '/slow') return void socket.resume().on('end', () => socket.destroy()); // never answers
      wsServer.handleUpgrade(req, socket, head, (ws) => {
        seen.push({ url: req.url, headers: req.headers });
        serverSockets.push(ws);
        ws.on('error', () => {});
        ws.on('message', (data, isBinary) => ws.send(data, { binary: isBinary }));
        if (req.url === '/greet') ws.send('hello first');
      });
    });
  });

  afterEach(() => {
    for (const ws of wsServer.clients) ws.terminate();
  });

  type Opened = { ws: WebSocket } | { status: number; headers: IncomingMessage['headers']; body: string };
  function dial(host: string, path = '/', protocols: string[] = [], options: { perMessageDeflate?: boolean } = {}): Promise<Opened> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${publicPort}${path}`, protocols, {
        headers: { host, cookie: 'sid=1', 'x-forwarded-for': '6.6.6.6' },
        ...options,
      });
      ws.on('open', () => resolve({ ws }));
      ws.on('unexpected-response', (_req, res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString() }));
      });
      ws.on('error', reject);
    });
  }
  async function openWs(...args: Parameters<typeof dial>): Promise<WebSocket> {
    const result = await dial(...args);
    if (!('ws' in result)) throw new Error(`refused with ${result.status} ${result.body}`);
    return result.ws;
  }
  const next = (ws: WebSocket): Promise<{ data: Buffer; isBinary: boolean }> =>
    new Promise((resolve) => ws.once('message', (data, isBinary) => resolve({ data: data as Buffer, isBinary })));
  const closed = (ws: WebSocket): Promise<{ code: number; reason: string }> =>
    new Promise((resolve) => ws.once('close', (code, reason) => resolve({ code, reason: reason.toString() })));
  const streamCount = (): number => relay.sessions().reduce((n, s) => n + s.activeStreams, 0);

  it('echoes text and binary, with the subprotocol, path, cookies and compression intact', async () => {
    const tunnel = await open('alice', 'demo');
    const events: { status: number; path: string }[] = [];
    tunnel.on('request', (e) => events.push({ status: e.status, path: e.path }));
    const ws = await openWs(`demo.${BASE}`, '/socket?room=1', ['chat.v1', 'chat.v2']);
    expect(ws.protocol).toBe('chat.v2');
    expect(ws.extensions).toContain('permessage-deflate');
    expect(seen[0]!.url).toBe('/socket?room=1');
    expect(seen[0]!.headers).toMatchObject({
      host: `demo.${BASE}`, cookie: 'sid=1', 'x-forwarded-for': '127.0.0.1', 'x-forwarded-host': `demo.${BASE}`,
    });

    let reply = next(ws);
    ws.send('héllo');
    expect(await reply).toMatchObject({ isBinary: false, data: Buffer.from('héllo') });
    reply = next(ws);
    ws.send(Buffer.from([0, 255, 1]));
    expect(await reply).toMatchObject({ isBinary: true, data: Buffer.from([0, 255, 1]) });
    // Reported when it opens, not when it ends.
    expect(events).toEqual([{ status: 101, path: '/socket?room=1' }]);
  });

  it('carries messages far larger than the flow-control window both ways', async () => {
    await open('alice', 'demo');
    const ws = await openWs(`demo.${BASE}`, '/', [], { perMessageDeflate: false });
    const big = randomBytes(5 * 1024 * 1024);
    const reply = next(ws);
    ws.send(big);
    expect((await reply).data.equals(big)).toBe(true);
  });

  it('delivers a message the server sends together with its 101', async () => {
    await open('alice', 'demo');
    const ws = new WebSocket(`ws://127.0.0.1:${publicPort}/greet`, { headers: { host: `demo.${BASE}` } });
    expect((await next(ws)).data.toString()).toBe('hello first');
    ws.terminate();
  });

  it('passes the close code and reason from either side and frees the stream', async () => {
    await open('alice', 'demo');
    const first = await openWs(`demo.${BASE}`);
    expect(streamCount()).toBe(1);
    const atCaller = closed(first);
    serverSockets[0]!.close(4123, 'server says bye');
    expect(await atCaller).toEqual({ code: 4123, reason: 'server says bye' });

    const second = await openWs(`demo.${BASE}`);
    const atServer = closed(serverSockets[1]!);
    second.close(4321, 'caller says bye');
    expect(await atServer).toEqual({ code: 4321, reason: 'caller says bye' });
    await until(() => streamCount() === 0);
  });

  it('tells the other side when one side vanishes without closing', async () => {
    await open('alice', 'demo');
    const first = await openWs(`demo.${BASE}`);
    const atServer = closed(serverSockets[0]!);
    first.terminate();
    expect((await atServer).code).toBe(1006);

    const second = await openWs(`demo.${BASE}`);
    const atCaller = closed(second);
    serverSockets[1]!.terminate();
    expect((await atCaller).code).toBe(1006);
    await until(() => streamCount() === 0);
  });

  it('drops open sockets on both ends when the tunnel closes', async () => {
    const tunnel = await open('alice', 'demo');
    const ws = await openWs(`demo.${BASE}`);
    const both = Promise.all([closed(ws), closed(serverSockets[0]!)]);
    await tunnel.close();
    await both;
  });

  it('works on a custom domain', async () => {
    await open('alice', 'demo', { hosts: ['hooks.customer.example'] });
    const ws = await openWs('hooks.customer.example');
    const reply = next(ws);
    ws.send('x');
    expect((await reply).data.toString()).toBe('x');
  });

  it('hands over a refusal from the local service, with its headers and body', async () => {
    await open('alice', 'demo');
    const reply = await dial(`demo.${BASE}`, '/refuse');
    expect(reply).toMatchObject({ status: 403, body: 'no sockets here', headers: { 'x-reason': 'test' } });
    expect((reply as { headers: Record<string, string> }).headers['x-exposeport-error']).toBeUndefined();
    await until(() => streamCount() === 0);
  });

  it('explains relay-side failures', async () => {
    const dead = createServer();
    await new Promise<void>((resolve) => dead.listen(0, '127.0.0.1', resolve));
    const deadPort = (dead.address() as AddressInfo).port;
    await new Promise<void>((resolve) => dead.close(() => resolve()));
    await open('alice', 'dead', {}, deadPort);
    expect(await dial(`dead.${BASE}`)).toMatchObject({ status: 502, headers: { 'x-exposeport-error': 'local_unreachable' } });
    expect(await dial(`nobody.${BASE}`)).toMatchObject({ status: 404, headers: { 'x-exposeport-error': 'tunnel_offline' } });
  });

  it('times out when the local service never answers, and caps open sockets per tunnel', async () => {
    await relay.close();
    await startRelay({ headTimeoutMs: 150, maxWebSocketsPerTunnel: 1 });
    await open('alice', 'demo');
    expect(await dial(`demo.${BASE}`, '/slow')).toMatchObject({ status: 504, headers: { 'x-exposeport-error': 'tunnel_timeout' } });
    const ws = await openWs(`demo.${BASE}`);
    expect(await dial(`demo.${BASE}`)).toMatchObject({ status: 503, headers: { 'x-exposeport-error': 'tunnel_busy' } });
    // The cap is for sockets only: plain requests still go through.
    expect((await via('demo')).status).toBe(200);
    ws.terminate();
    await until(() => streamCount() === 0);
    (await openWs(`demo.${BASE}`)).terminate();
  });

  it('gives an open socket its own idle limit', async () => {
    await relay.close();
    await startRelay({ idleTimeoutMs: 100, webSocketIdleTimeoutMs: 600 });
    await open('alice', 'demo');
    const ws = await openWs(`demo.${BASE}`);
    const started = Date.now();
    expect((await closed(ws)).code).toBe(1006);
    expect(Date.now() - started).toBeGreaterThan(400);
  });

  it('answers 501 for clients that did not announce the feature and for other upgrades', async () => {
    const old = await rawConnect(ticketFor('alice', 'old'));
    if (!('ws' in old)) throw new Error('handshake refused');
    expect(await dial(`old.${BASE}`)).toMatchObject({ status: 501, headers: { 'x-exposeport-error': 'websocket_not_supported' } });
    old.ws.terminate();
    await open('alice', 'demo');
    const h2c = await via('demo', '/', { headers: { connection: 'Upgrade', upgrade: 'h2c' } });
    expect(h2c.headers['x-exposeport-error']).toBe('upgrade_not_supported');
  });
});

describe('request inspector', () => {
  it('captures traffic without changing it, and replays a request to the local service', async () => {
    const inspector = new Inspector({ maxBodyBytes: 1024 });
    const tunnel = await connect({ port: localPort, name: 'demo', ticketProvider: provider('alice'), inspector });
    tunnels.push(tunnel);

    await via('demo', '/hooks?x=1', { method: 'POST', body: '{"id":7}', headers: { 'x-signature': 'abc' } });
    await until(() => inspector.list()[0]?.status === 200);
    const captured = inspector.get(1)!;
    expect(captured).toMatchObject({ method: 'POST', path: '/hooks?x=1', replayOf: null, replayBlocked: null });
    expect(captured.requestBody).toEqual({ size: 8, truncated: false, text: '{"id":7}' });
    expect(captured.requestHeaders).toContainEqual(['x-signature', 'abc']);
    expect(JSON.parse(captured.responseBody.text!).url).toBe('/hooks?x=1');

    const replayed = await inspector.replay(1);
    expect(replayed).toMatchObject({ id: 2, replayOf: 1, status: 200 });
    const echoed = JSON.parse(replayed.responseBody.text!);
    expect(echoed).toMatchObject({ method: 'POST', url: '/hooks?x=1', bodyLength: 8 });
    expect(echoed.headers['x-signature']).toBe('abc');

    // Larger than both the capture limit and the flow-control window: still delivered whole.
    const upload = randomBytes(1024 * 1024);
    const up = JSON.parse((await via('demo', '/upload', { method: 'PUT', body: upload })).body.toString());
    expect(up.bodySha).toBe(createHash('sha256').update(upload).digest('hex'));
    await until(() => inspector.list()[0]?.status === 200);
    const big = inspector.get(3)!;
    expect(big.requestBody).toMatchObject({ size: upload.length, truncated: true });
    expect(big.replayBlocked).toContain('too large');
    await expect(inspector.replay(3)).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('records why a request failed', async () => {
    const inspector = new Inspector();
    const tunnel = await connect({ port: localPort, name: 'demo', ticketProvider: provider('alice'), inspector });
    tunnels.push(tunnel);
    const pending = via('demo', '/hang');
    await until(() => inspector.list().length === 1);
    expect(inspector.list()[0]!.status).toBeNull();
    await tunnel.close();
    expect((await pending).status).toBe(502);
    expect(inspector.get(1)).toMatchObject({ status: 502, error: 'the tunnel connection was lost' });
  });
});

describe('host header rewriting', () => {
  it('rewrites Host to <host>:<port> for "rewrite" while preserving X-Forwarded-Host and avoiding duplicates', async () => {
    const inspector = new Inspector();
    const tunnel = await connect({
      port: localPort,
      host: '127.0.0.1',
      hostHeader: 'rewrite',
      name: 'demo',
      ticketProvider: provider('alice'),
      inspector,
    });
    tunnels.push(tunnel);

    const reply = JSON.parse((await via('demo', '/check')).body.toString());
    expect(reply.headers.host).toBe(`127.0.0.1:${localPort}`);
    expect(reply.headers['x-forwarded-host']).toBe(`demo.${BASE}`);
    const hostNames = (reply.rawHeaders as string[]).filter((h, i) => i % 2 === 0 && h.toLowerCase() === 'host');
    expect(hostNames).toHaveLength(1);

    await until(() => inspector.list()[0]?.status === 200);
    const captured = inspector.get(1)!;
    expect(captured.requestHeaders.filter(([k]) => k.toLowerCase() === 'host')).toEqual([['host', `127.0.0.1:${localPort}`]]);
  });

  it('uses an explicit Host header value', async () => {
    const tunnel = await connect({
      port: localPort,
      host: '127.0.0.1',
      hostHeader: 'app.local:8080',
      name: 'demo',
      ticketProvider: provider('alice'),
    });
    tunnels.push(tunnel);

    const reply = JSON.parse((await via('demo', '/check')).body.toString());
    expect(reply.headers.host).toBe('app.local:8080');
    expect(reply.headers['x-forwarded-host']).toBe(`demo.${BASE}`);
  });

  it('rejects empty or malformed hostHeader values', async () => {
    for (const bad of ['', '   ', 'bad host', 'good.local\r\nX-Injected: 1']) {
      await expect(connect({ port: localPort, hostHeader: bad, ticketProvider: provider('alice') }))
        .rejects.toMatchObject({ code: 'bad_request' });
    }
  });

  it('rewrites Host on WebSocket upgrade requests', async () => {
    const seenHosts: (string | undefined)[] = [];
    const wss = new WebSocketServer({ server: local });
    wss.on('connection', (socket, req) => {
      seenHosts.push(req.headers.host);
      socket.close();
    });
    try {
      const tunnel = await connect({
        port: localPort,
        host: '127.0.0.1',
        hostHeader: 'rewrite',
        name: 'demo',
        ticketProvider: provider('alice'),
      });
      tunnels.push(tunnel);

      const ws = new WebSocket(`ws://127.0.0.1:${publicPort}/ws`, { headers: { host: `demo.${BASE}` } });
      await new Promise<void>((resolve) => ws.once('close', () => resolve()));
      expect(seenHosts).toEqual([`127.0.0.1:${localPort}`]);
    } finally {
      wss.close();
    }
  });
});
