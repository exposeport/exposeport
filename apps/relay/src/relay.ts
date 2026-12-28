import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  createServer,
  STATUS_CODES,
  validateHeaderName,
  validateHeaderValue,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import {
  checkTunnelName,
  CloseCode,
  CONNECT_PATH,
  CONNECTION_HIGH_WATER_MARK,
  decodeFrame,
  encodeFrame,
  encodeJsonFrame,
  encodeWindow,
  FEATURE_WEBSOCKET,
  FEATURES_HEADER,
  FrameType,
  parseResetInfo,
  parseResponseHead,
  parseWindow,
  PROTOCOL_VERSION,
  ProtocolError,
  pumpSocket,
  ReceiveWindow,
  SendGate,
  SendWindow,
  stripHopByHop,
  SUBPROTOCOL,
  SUBPROTOCOL_RE,
  TICKET_TTL_SECONDS,
  MAX_CUSTOM_HOSTS_PER_TUNNEL,
  type ErrorCode,
  TicketError,
  tunnelNameFromHost,
  verifyTicket,
  type ControlMessage,
  type HeaderList,
  type RequestHead,
  type TicketPayload,
} from '@exposeport/protocol';
import type { RelayConfig } from './config.js';
import { INTERSTITIAL_COOKIE, sendErrorPage, sendInterstitial } from './pages.js';

/** Structured event sink. Events never contain credentials, headers or bodies. */
export type RelayLogger = (event: string, fields: Record<string, string | number | boolean>) => void;

interface Stream {
  id: number;
  req: IncomingMessage;
  /** Where the answer goes: a normal response, or the raw socket of a WebSocket request. */
  target: { res: ServerResponse; upgrade?: undefined } | { res?: undefined; upgrade: Upgrade };
  wantsHtml: boolean;
  headReceived: boolean;
  send: SendWindow;
  recv: ReceiveWindow;
  headTimer: NodeJS.Timeout | null;
  idleTimer: NodeJS.Timeout | null;
}

interface Upgrade {
  socket: Duplex;
  /** Bytes the caller sent right behind its request head. */
  early: Buffer;
  /** The local service answered 101: DATA is now the raw connection. */
  accepted: boolean;
  callerEnded: boolean;
  clientEnded: boolean;
}

/** Why a request is not sent into a tunnel. */
interface Refusal {
  status: number;
  code: string;
  title: string;
  detail: string;
  retryAfter?: string;
}

interface Session {
  id: string;
  name: string;
  userId: string;
  tunnelId: string;
  tokenId: string;
  /** Verified custom domains currently routed to this tunnel. */
  hosts: string[];
  ws: WebSocket;
  sendGate: SendGate;
  /** The client announced WebSocket passthrough. */
  webSockets: boolean;
  connectedAt: number;
  lastRefreshAt: number;
  ticketExp: number;
  alive: boolean;
  missedPings: number;
  streams: Map<number, Stream>;
  nextStreamId: number;
  requests: number;
  bytesIn: number;
  bytesOut: number;
  rateWindowStart: number;
  rateCount: number;
}

interface Usage {
  requests: number;
  bytesIn: number;
  bytesOut: number;
}

export interface SessionInfo {
  sessionId: string;
  name: string;
  userId: string;
  tunnelId: string;
  tokenId: string;
  hosts: string[];
  connectedAt: number;
  lastRefreshAt: number;
  activeStreams: number;
  requests: number;
  bytesIn: number;
  bytesOut: number;
}

export interface Relay {
  /** Public listener: tunnel traffic and the client WebSocket endpoint. Has no management routes. */
  publicServer: Server;
  /** Private listener: management API only. Must never be routed from the internet. */
  mgmtServer: Server;
  listen(ports: { publicPort: number; mgmtPort: number; host?: string }): Promise<{ publicPort: number; mgmtPort: number }>;
  close(): Promise<void>;
  sessions(): SessionInfo[];
  /** Runs the heartbeat / ticket-refresh sweep once. Exposed for tests. */
  sweep(now?: number): void;
}

const MAX_CONTROL_MESSAGE = 4096;
const MAX_MESSAGE_BYTES = 1024 * 1024;
const REFUSED_SOCKET_LINGER_MS = 30_000;
/** Consecutive missed pings before dropping an idle connection (~60-80 s at the default 20 s interval). */
const MAX_MISSED_PINGS = 3;

/** What a client is told when the control plane closes its tunnel, by the `reason` given to /internal/kill. */
const KILL_NOTICES: Record<string, { error: ErrorCode; message: string }> = {
  revoked: { error: 'unauthorized', message: 'the API token that opened this tunnel was revoked' },
  released: { error: 'tunnel_released', message: "this tunnel's name was released from the dashboard or CLI" },
  suspended: { error: 'account_suspended', message: 'this account is suspended' },
  deleted: { error: 'unauthorized', message: 'this account was deleted' },
  disconnected: { error: 'tunnel_closed', message: 'this tunnel was disconnected by an administrator' },
};

export function createRelay(config: RelayConfig, log: RelayLogger = () => {}): Relay {
  const byName = new Map<string, Session>();
  /** Custom domain -> live session. Filled only from signed tickets and the management API. */
  const byHost = new Map<string, Session>();
  const usage = new Map<string, Usage>();
  const connectAttempts = new Map<string, { windowStart: number; count: number }>();
  let totalStreams = 0;
  const startedAt = Date.now();

  /**
   * Recent kills. A ticket issued before a kill may still be inside its 60-second lifetime, so without
   * this a client could reconnect right after a revocation and hold the tunnel for the whole refresh
   * grace window. Tickets that match a kill and were issued at or before it are refused.
   */
  interface KillRecord { userId?: string; tunnelId?: string; tokenId?: string; atSeconds: number; expiresAt: number }
  let kills: KillRecord[] = [];
  const KILL_MEMORY_MS = (TICKET_TTL_SECONDS + 30) * 1000;
  /** Tolerated clock difference between the control plane (which stamps `iat`) and this relay. */
  const KILL_SKEW_SECONDS = 5;

  function predatesKill(ticket: TicketPayload): boolean {
    const now = Date.now();
    return kills.some(
      (kill) =>
        kill.expiresAt > now &&
        ticket.iat <= kill.atSeconds + KILL_SKEW_SECONDS &&
        (kill.userId === ticket.sub || kill.tunnelId === ticket.tid || kill.tokenId === ticket.tok),
    );
  }

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_MESSAGE_BYTES,
    perMessageDeflate: false,
    handleProtocols: (protocols) => (protocols.has(SUBPROTOCOL) ? SUBPROTOCOL : false),
  });

  // ── helpers ────────────────────────────────────────────────────────────────

  const hostOf = (req: IncomingMessage): string =>
    (req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');

  function clientIp(req: IncomingMessage): string {
    if (config.trustProxy) {
      const forwarded = req.headers['x-forwarded-for'];
      const value = Array.isArray(forwarded) ? forwarded.join(',') : forwarded;
      // The proxy appends the address it saw, so the right-most entry is the one we can trust.
      const last = value?.split(',').pop()?.trim();
      if (last) return last;
    }
    return req.socket.remoteAddress ?? 'unknown';
  }

  const publicUrl = (name: string): string =>
    `${config.publicScheme}://${name}.${config.tunnelBaseDomain}${config.publicPortSuffix}`;

  function addUsage(session: Session, delta: Partial<Usage>): void {
    let entry = usage.get(session.userId);
    if (!entry) usage.set(session.userId, (entry = { requests: 0, bytesIn: 0, bytesOut: 0 }));
    entry.requests += delta.requests ?? 0;
    entry.bytesIn += delta.bytesIn ?? 0;
    entry.bytesOut += delta.bytesOut ?? 0;
    session.requests += delta.requests ?? 0;
    session.bytesIn += delta.bytesIn ?? 0;
    session.bytesOut += delta.bytesOut ?? 0;
  }

  function sendFrame(session: Session, frame: Uint8Array): void {
    if (session.ws.readyState === session.ws.OPEN) {
      session.ws.send(frame, { binary: true }, () => session.sendGate.drain());
    }
  }

  function sendControl(ws: WebSocket, message: ControlMessage): void {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
  }

  function resetToClient(session: Session, streamId: number, code: string, message: string): void {
    sendFrame(session, encodeJsonFrame(FrameType.RESET, streamId, { code, message }));
  }

  function releaseStream(session: Session, stream: Stream, reason: string): void {
    if (!session.streams.delete(stream.id)) return;
    totalStreams--;
    if (stream.headTimer) clearTimeout(stream.headTimer);
    if (stream.idleTimer) clearTimeout(stream.idleTimer);
    stream.send.close(new Error(reason));
  }

  /** Ends the public response for a stream that failed, with an explicit relay error. */
  function failStream(session: Session, stream: Stream, status: number, code: string, title: string, detail: string): void {
    releaseStream(session, stream, code);
    const { res, upgrade } = stream.target;
    if (stream.headReceived || res?.headersSent) {
      // The response already started; the only honest signal left is an aborted connection.
      (res ?? upgrade!.socket).destroy();
    } else if (res) {
      sendErrorPage(res, stream.wantsHtml, { status, code, title, detail, siteUrl: config.siteUrl });
    } else {
      refuseUpgrade(upgrade!.socket, { status, code, title, detail });
    }
    stream.req.resume();
  }

  function touch(session: Session, stream: Stream): void {
    if (stream.idleTimer) clearTimeout(stream.idleTimer);
    const { upgrade } = stream.target;
    const open = upgrade?.accepted && !upgrade.callerEnded && !upgrade.clientEnded;
    stream.idleTimer = setTimeout(() => {
      resetToClient(session, stream.id, 'timeout', 'stream idle for too long');
      failStream(session, stream, 504, 'tunnel_timeout', 'Tunnel timed out', 'No data moved through this request for too long.');
    }, open ? config.webSocketIdleTimeoutMs : config.idleTimeoutMs);
  }

  /**
   * Routes exactly `hosts` (custom domains from the session's latest ticket) to this session. The control
   * plane guarantees a hostname belongs to one tunnel, so a newer ticket simply takes the mapping over.
   */
  function setHosts(session: Session, hosts: readonly string[]): void {
    for (const host of session.hosts) {
      if (byHost.get(host) === session) byHost.delete(host);
    }
    session.hosts = hosts.filter((host) =>
      host !== config.connectHost && host !== config.tunnelBaseDomain && !host.endsWith(`.${config.tunnelBaseDomain}`));
    for (const host of session.hosts) byHost.set(host, session);
  }

  function closeSession(session: Session, code: number, reason: string): void {
    if (byName.get(session.name) === session) byName.delete(session.name);
    setHosts(session, []);
    session.sendGate.drain(true);
    for (const stream of [...session.streams.values()]) {
      failStream(session, stream, 502, 'tunnel_disconnected', 'Tunnel disconnected',
        'The tunnel client went away while this request was in flight.');
    }
    if (session.ws.readyState === session.ws.OPEN || session.ws.readyState === session.ws.CONNECTING) {
      session.ws.close(code, reason);
      // Do not wait forever for a peer that never answers the close frame.
      setTimeout(() => session.ws.terminate(), 5000).unref();
    }
  }

  // ── public HTTP: tunnel traffic ────────────────────────────────────────────

  /** Finds the live tunnel a public host belongs to. */
  function findSession(host: string): Session | Refusal {
    const name = tunnelNameFromHost(host, config.tunnelBaseDomain);
    // Either a tunnel name under the base domain, or a custom domain a live tunnel's ticket lists.
    const underBase = host === config.tunnelBaseDomain || host.endsWith(`.${config.tunnelBaseDomain}`);
    const session = name ? byName.get(name) : underBase ? undefined : byHost.get(host);
    if (!session) {
      if (name) {
        return {
          status: 404, code: 'tunnel_offline', title: 'Tunnel offline',
          detail: `No tunnel is connected at ${host} right now. If it is yours, start it with: exposeport http <port> --name ${name}`,
        };
      }
      // Unknown name shape under the base domain, or a custom domain with no live tunnel. The answer is
      // the same whether or not that domain is registered, so the relay is no registration oracle.
      return {
        status: 404, code: 'unknown_host', title: 'Unknown host',
        detail: underBase
          ? 'This address is not an ExposePort tunnel.'
          : `No tunnel is serving ${host} right now. If this is your domain, start its tunnel and check the domain in your ExposePort dashboard.`,
      };
    }
    return session;
  }

  /** Counts one more request against the tunnel's fair-use ceilings, or says why it cannot be taken. */
  function overCapacity(session: Session): Refusal | null {
    const now = Date.now();
    if (now - session.rateWindowStart >= 60_000) {
      session.rateWindowStart = now;
      session.rateCount = 0;
    }
    if (++session.rateCount > config.maxRequestsPerMinute) {
      return {
        status: 429, code: 'tunnel_rate_limited', title: 'Too many requests', retryAfter: '30',
        detail: 'This tunnel is receiving requests faster than the fair-use ceiling allows. Try again shortly.',
      };
    }
    if (session.streams.size >= config.maxStreamsPerTunnel) {
      return {
        status: 503, code: 'tunnel_busy', title: 'Tunnel busy',
        detail: 'This tunnel has too many requests in flight. Try again shortly.',
      };
    }
    if (totalStreams >= config.maxStreamsTotal) {
      return {
        status: 503, code: 'relay_busy', title: 'Relay busy',
        detail: 'ExposePort is at capacity right now. Try again shortly.',
      };
    }
    return null;
  }

  function handleRequest(req: IncomingMessage, res: ServerResponse): void {
    const host = hostOf(req);
    const wantsHtml = (req.headers.accept ?? '').includes('text/html');
    const refuse = ({ retryAfter, ...refusal }: Refusal): void => {
      if (retryAfter) res.setHeader('retry-after', retryAfter);
      sendErrorPage(res, wantsHtml, { ...refusal, siteUrl: config.siteUrl });
      req.resume();
    };

    if (host === config.connectHost) {
      return refuse({
        status: 426, code: 'websocket_required', title: 'WebSocket required',
        detail: `This host only accepts ExposePort client connections (WebSocket ${SUBPROTOCOL} at ${CONNECT_PATH}).`,
      });
    }
    const session = findSession(host);
    if ('status' in session) return refuse(session);

    if (
      config.interstitial && req.method === 'GET' && wantsHtml &&
      (req.headers['user-agent'] ?? '').startsWith('Mozilla/') &&
      !req.headers['exposeport-skip-warning'] &&
      !(req.headers.cookie ?? '').split(';').some((c) => c.trim() === `${INTERSTITIAL_COOKIE}=1`)
    ) {
      req.resume();
      return sendInterstitial(res, host, config.siteUrl);
    }

    const declaredLength = Number(req.headers['content-length'] ?? 0);
    if (declaredLength > config.maxRequestBodyBytes) {
      return refuse({
        status: 413, code: 'request_too_large', title: 'Request too large',
        detail: `Request bodies through a tunnel are limited to ${config.maxRequestBodyBytes} bytes.`,
      });
    }
    const busy = overCapacity(session);
    if (busy) return refuse(busy);

    const stream = openStream(session, req, host, { res });
    res.on('close', () => callerGone(session, stream));
    void pumpRequestBody(session, stream);
  }

  /** The public caller hung up before the exchange finished. */
  function callerGone(session: Session, stream: Stream): void {
    if (!session.streams.has(stream.id)) return;
    resetToClient(session, stream.id, 'client_aborted', 'the caller closed the connection');
    releaseStream(session, stream, 'client_aborted');
  }

  /** Registers a stream, sends OPEN to the client and starts the timers. */
  function openStream(session: Session, req: IncomingMessage, host: string, target: Stream['target']): Stream {
    let id = session.nextStreamId;
    while (session.streams.has(id)) id = id >= 0xffffffff ? 1 : id + 1;
    session.nextStreamId = id >= 0xffffffff ? 1 : id + 1;

    const stream: Stream = {
      id,
      req,
      target,
      wantsHtml: (req.headers.accept ?? '').includes('text/html'),
      headReceived: false,
      send: new SendWindow((chunk) => sendFrame(session, encodeFrame(FrameType.DATA, id, chunk)), session.sendGate),
      recv: new ReceiveWindow((credit) => sendFrame(session, encodeWindow(id, credit))),
      headTimer: null,
      idleTimer: null,
    };
    session.streams.set(id, stream);
    totalStreams++;
    addUsage(session, { requests: 1 });

    const pairs: HeaderList = [];
    for (let i = 0; i + 1 < req.rawHeaders.length; i += 2) pairs.push([req.rawHeaders[i]!, req.rawHeaders[i + 1]!]);
    const forwardedProto = config.trustProxy ? req.headers['x-forwarded-proto'] : undefined;
    const headers = stripHopByHop(pairs).filter(([n]) => !/^x-forwarded-(for|proto|host)$/i.test(n));
    headers.push(
      ['X-Forwarded-For', clientIp(req)],
      ['X-Forwarded-Proto', (Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto) ?? config.publicScheme],
      ['X-Forwarded-Host', host],
    );
    const head: RequestHead = { method: req.method ?? 'GET', path: req.url ?? '/', headers };
    if (target.upgrade) head.upgrade = 'websocket';
    sendFrame(session, encodeJsonFrame(FrameType.OPEN, id, head));

    stream.headTimer = setTimeout(() => {
      resetToClient(session, id, 'timeout', 'no response head in time');
      failStream(session, stream, 504, 'tunnel_timeout', 'Tunnel timed out',
        'The local service behind this tunnel did not start responding in time.');
    }, config.headTimeoutMs);
    touch(session, stream);
    return stream;
  }

  async function pumpRequestBody(session: Session, stream: Stream): Promise<void> {
    let received = 0;
    try {
      for await (const chunk of stream.req as AsyncIterable<Buffer>) {
        received += chunk.length;
        if (received > config.maxRequestBodyBytes) {
          resetToClient(session, stream.id, 'request_too_large', 'request body exceeds the relay limit');
          failStream(session, stream, 413, 'request_too_large', 'Request too large',
            `Request bodies through a tunnel are limited to ${config.maxRequestBodyBytes} bytes.`);
          return;
        }
        addUsage(session, { bytesIn: chunk.length });
        touch(session, stream);
        await stream.send.write(chunk);
      }
      if (session.streams.has(stream.id)) sendFrame(session, encodeFrame(FrameType.END, stream.id));
    } catch {
      // Stream was released (response finished early, reset, or caller aborted): discard the rest.
      stream.req.resume();
    }
  }

  // ── frames from the tunnel client ──────────────────────────────────────────

  function handleFrame(session: Session, data: Uint8Array): void {
    const frame = decodeFrame(data);
    const stream = session.streams.get(frame.streamId);
    if (!stream) return; // Late frame for a stream that already ended on our side.
    touch(session, stream);

    switch (frame.type) {
      case FrameType.HEAD: {
        if (stream.headReceived) throw new ProtocolError('duplicate HEAD');
        const head = parseResponseHead(frame.payload);
        const { res, upgrade } = stream.target;
        if (head.status < 200 && !(upgrade && head.status === 101)) throw new ProtocolError('informational responses are not supported');
        stream.headReceived = true;
        if (stream.headTimer) clearTimeout(stream.headTimer);
        stream.headTimer = null;
        const flat: string[] = [];
        for (const [name, value] of stripHopByHop(head.headers)) {
          if (name.toLowerCase() !== 'x-robots-tag') flat.push(name, value);
        }
        // Tunnels are development endpoints; keep them out of search indexes.
        flat.push('X-Robots-Tag', 'noindex, nofollow');
        try {
          if (res) res.writeHead(head.status, flat);
          else answerUpgrade(session, stream, upgrade!, head.status, flat);
        } catch {
          stream.headReceived = false;
          resetToClient(session, stream.id, 'bad_response', 'response headers were not valid HTTP');
          failStream(session, stream, 502, 'bad_response', 'Bad response from local service',
            'The local service returned headers that are not valid HTTP.');
        }
        return;
      }
      case FrameType.DATA: {
        if (!stream.headReceived) throw new ProtocolError('DATA before HEAD');
        const size = frame.payload.length;
        stream.recv.received(size);
        addUsage(session, { bytesOut: size });
        const { res, upgrade } = stream.target;
        if (upgrade?.clientEnded) throw new ProtocolError('DATA after END');
        (res ?? upgrade!.socket).write(frame.payload, () => {
          if (session.streams.has(stream.id)) stream.recv.consumed(size);
        });
        return;
      }
      case FrameType.END: {
        if (!stream.headReceived) throw new ProtocolError('END before HEAD');
        const { res, upgrade } = stream.target;
        if (upgrade?.accepted && !upgrade.callerEnded) {
          // Half-closed: the caller may still have bytes to send.
          upgrade.clientEnded = true;
          touch(session, stream);
          upgrade.socket.end();
          return;
        }
        releaseStream(session, stream, 'complete');
        if (res) res.end();
        else endSocket(upgrade!.socket);
        return;
      }
      case FrameType.RESET: {
        const info = parseResetInfo(frame.payload);
        const unreachable = info.code === 'local_unreachable';
        failStream(session, stream, 502, unreachable ? 'local_unreachable' : 'tunnel_reset',
          unreachable ? 'Local service unreachable' : 'Tunnel request failed',
          unreachable
            ? 'The tunnel is connected, but nothing answered on the local port it forwards to.'
            : 'The tunnel client aborted this request.');
        return;
      }
      case FrameType.WINDOW:
        stream.send.addCredit(parseWindow(frame.payload));
        return;
      default:
        throw new ProtocolError(`frame type ${frame.type} is not valid from a client`);
    }
  }

  /** Writes the response head for a WebSocket request; on 101, joins the two connections. */
  function answerUpgrade(session: Session, stream: Stream, upgrade: Upgrade, status: number, flat: string[]): void {
    const { socket } = upgrade;
    let text = `HTTP/1.1 ${status} ${STATUS_CODES[status] ?? 'Unknown'}\r\n`;
    for (let i = 0; i < flat.length; i += 2) {
      // This head is written by hand, so check what writeHead() would have checked.
      validateHeaderName(flat[i]!);
      validateHeaderValue(flat[i]!, flat[i + 1]!);
      text += `${flat[i]}: ${flat[i + 1]}\r\n`;
    }
    text += status === 101 ? 'Connection: Upgrade\r\nUpgrade: websocket\r\n\r\n' : 'Connection: close\r\n\r\n';
    socket.write(text, 'latin1');
    if (status !== 101) {
      socket.resume(); // Refused by the local service. Nothing more to read, but notice a hang-up.
      return;
    }
    upgrade.accepted = true;
    touch(session, stream);
    if (upgrade.early.length > 0) socket.unshift(upgrade.early);
    pumpSocket(socket, stream.send, (bytes) => {
      addUsage(session, { bytesIn: bytes });
      if (session.streams.has(stream.id)) touch(session, stream);
    }, () => {
      if (!session.streams.has(stream.id)) return;
      upgrade.callerEnded = true;
      sendFrame(session, encodeFrame(FrameType.END, stream.id));
      if (upgrade.clientEnded) releaseStream(session, stream, 'complete');
      else touch(session, stream);
    });
  }

  function handleControl(session: Session, text: string): void {
    if (text.length > MAX_CONTROL_MESSAGE) throw new ProtocolError('control message too large');
    let message: ControlMessage;
    try {
      message = JSON.parse(text) as ControlMessage;
    } catch {
      throw new ProtocolError('control message is not JSON');
    }
    if (message?.type !== 'refresh' || typeof message.ticket !== 'string') {
      throw new ProtocolError('unknown control message');
    }
    let payload: TicketPayload;
    try {
      payload = verifyTicket(message.ticket, config.ticketPublicKey);
    } catch (error) {
      // A bad refresh does not drop the tunnel by itself; the grace window decides.
      const code = error instanceof TicketError ? error.code : 'ticket_invalid';
      sendControl(session.ws, { type: 'error', error: code, message: 'ticket refresh rejected' });
      return;
    }
    if (predatesKill(payload)) {
      sendControl(session.ws, { type: 'error', error: 'ticket_expired', message: 'ticket predates a revocation' });
      return;
    }
    if (payload.sub !== session.userId || payload.tid !== session.tunnelId || payload.name !== session.name) {
      sendControl(session.ws, { type: 'error', error: 'ticket_invalid', message: 'ticket is for a different tunnel' });
      return;
    }
    session.lastRefreshAt = Date.now();
    session.ticketExp = payload.exp;
    session.tokenId = payload.tok;
    setHosts(session, payload.hosts ?? []);
    sendControl(session.ws, { type: 'refreshed', ticketExp: payload.exp });
  }

  // ── client handshake ───────────────────────────────────────────────────────

  /** Ends a raw socket, and drops it if the peer does not hang up too (nothing else would time it out). */
  function endSocket(socket: Duplex, data?: string): void {
    socket.end(data);
    socket.resume();
    const timer = setTimeout(() => socket.destroy(), REFUSED_SOCKET_LINGER_MS);
    timer.unref();
    socket.once('close', () => clearTimeout(timer));
  }

  function rejectUpgrade(socket: Duplex, status: number, error: string, message: string, extraHeaders = ''): void {
    const body = JSON.stringify({ error, message });
    endSocket(
      socket,
      `HTTP/1.1 ${status} ${STATUS_CODES[status] ?? 'Error'}\r\n` +
        'Content-Type: application/json; charset=utf-8\r\n' +
        `Content-Length: ${Buffer.byteLength(body)}\r\n` +
        `${extraHeaders}Cache-Control: no-store\r\nConnection: close\r\n\r\n` +
        body,
    );
  }

  /** Refuses a WebSocket request to a tunnel, marked as the relay's own answer like every error page. */
  function refuseUpgrade(socket: Duplex, refusal: Refusal): void {
    rejectUpgrade(socket, refusal.status, refusal.code, `${refusal.title}. ${refusal.detail}`,
      `X-ExposePort-Error: ${refusal.code}\r\nX-Robots-Tag: noindex, nofollow\r\n` +
        (refusal.retryAfter ? `Retry-After: ${refusal.retryAfter}\r\n` : ''));
  }

  /** A caller asks for a WebSocket on a tunnel address. */
  function handleTunnelUpgrade(req: IncomingMessage, socket: Duplex, early: Buffer, host: string): void {
    const session = findSession(host);
    if ('status' in session) return refuseUpgrade(socket, session);
    if (req.method !== 'GET' || (req.headers.upgrade ?? '').trim().toLowerCase() !== 'websocket') {
      return refuseUpgrade(socket, {
        status: 501, code: 'upgrade_not_supported', title: 'Upgrade not supported',
        detail: 'Only WebSocket upgrades can pass through a tunnel.',
      });
    }
    if (!session.webSockets) {
      return refuseUpgrade(socket, {
        status: 501, code: 'websocket_not_supported', title: 'WebSocket not supported',
        detail: 'The client running this tunnel does not support WebSocket connections. Update it.',
      });
    }
    const busy = overCapacity(session);
    if (busy) return refuseUpgrade(socket, busy);
    let open = 0;
    for (const stream of session.streams.values()) if (stream.target.upgrade) open++;
    if (open >= config.maxWebSocketsPerTunnel) {
      return refuseUpgrade(socket, {
        status: 503, code: 'tunnel_busy', title: 'Tunnel busy',
        detail: 'This tunnel has too many WebSocket connections open.',
      });
    }
    if (socket instanceof Socket) {
      socket.setNoDelay(true);
      // The long idle limit would otherwise keep a vanished caller's stream for an hour.
      socket.setKeepAlive(true, 30_000);
    }
    const stream = openStream(session, req, host, {
      upgrade: { socket, early, accepted: false, callerEnded: false, clientEnded: false },
    });
    socket.on('close', () => callerGone(session, stream));
  }

  const sessionsOf = (userId: string, exceptName: string): number => {
    let count = 0;
    for (const s of byName.values()) if (s.userId === userId && s.name !== exceptName) count++;
    return count;
  };

  function handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    socket.on('error', () => socket.destroy());
    const host = hostOf(req);
    const path = (req.url ?? '').split('?')[0];
    if (host !== config.connectHost) return handleTunnelUpgrade(req, socket, head, host);
    if (path !== CONNECT_PATH) {
      return rejectUpgrade(socket, 404, 'not_found', `ExposePort clients connect at ${CONNECT_PATH}.`);
    }

    const ip = clientIp(req);
    const now = Date.now();
    let attempts = connectAttempts.get(ip);
    if (!attempts || now - attempts.windowStart >= 60_000) {
      connectAttempts.set(ip, (attempts = { windowStart: now, count: 0 }));
    }
    if (++attempts.count > config.maxConnectsPerMinutePerIp) {
      return rejectUpgrade(socket, 429, 'rate_limited', 'Too many connection attempts. Wait a minute and retry.');
    }

    const offered = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((p) => p.trim());
    if (!offered.includes(SUBPROTOCOL)) {
      const majors = offered.map((p) => SUBPROTOCOL_RE.exec(p)?.[1]).filter(Boolean);
      return rejectUpgrade(socket, 426, 'unsupported_protocol',
        majors.length
          ? `This relay speaks protocol v${PROTOCOL_VERSION}; the client offered v${majors.join(', v')}. Update the ExposePort client.`
          : `Missing WebSocket subprotocol. This relay speaks ${SUBPROTOCOL}.`);
    }

    const auth = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization ?? ''));
    if (!auth) return rejectUpgrade(socket, 401, 'unauthorized', 'Missing ticket.');
    let ticket: TicketPayload;
    try {
      ticket = verifyTicket(auth[1]!, config.ticketPublicKey);
    } catch (error) {
      const code = error instanceof TicketError ? error.code : 'ticket_invalid';
      return rejectUpgrade(socket, 401, code, error instanceof Error ? error.message : 'invalid ticket');
    }
    if (!checkTunnelName(ticket.name).ok) {
      return rejectUpgrade(socket, 401, 'ticket_invalid', 'ticket names a host this relay will not serve');
    }
    if (predatesKill(ticket)) {
      // Not final for the client: it asks the control plane again, which refuses if access is gone.
      return rejectUpgrade(socket, 401, 'ticket_expired', 'ticket was issued before this tunnel was closed; request a new one');
    }
    if (sessionsOf(ticket.sub, ticket.name) >= ticket.max) {
      return rejectUpgrade(socket, 429, 'tunnel_limit',
        `Your plan allows ${ticket.max} tunnels online at once and they are all in use. Stop one and retry.`);
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      // Re-check: handleUpgrade may complete after other handshakes for the same account.
      if (sessionsOf(ticket.sub, ticket.name) >= ticket.max) {
        sendControl(ws, { type: 'error', error: 'tunnel_limit', message: 'tunnel limit reached' });
        ws.close(CloseCode.KILLED, 'tunnel_limit');
        return;
      }
      const features = String(req.headers[FEATURES_HEADER] ?? '').split(',').map((f) => f.trim().toLowerCase());
      registerSession(ws, ticket, features.includes(FEATURE_WEBSOCKET));
    });
  }

  function registerSession(ws: WebSocket, ticket: TicketPayload, webSockets: boolean): void {
    const previous = byName.get(ticket.name);
    if (previous) {
      const sameOwner = previous.userId === ticket.sub && previous.tunnelId === ticket.tid;
      log('session_replaced', { name: ticket.name, sameOwner });
      closeSession(previous, sameOwner ? CloseCode.REPLACED : CloseCode.KILLED,
        sameOwner ? 'replaced by a newer connection' : 'tunnel name reassigned');
    }
    const now = Date.now();
    const session: Session = {
      id: randomUUID(),
      name: ticket.name,
      userId: ticket.sub,
      tunnelId: ticket.tid,
      tokenId: ticket.tok,
      hosts: [],
      ws,
      sendGate: new SendGate(() => ws.readyState === ws.OPEN && ws.bufferedAmount >= CONNECTION_HIGH_WATER_MARK),
      webSockets,
      connectedAt: now,
      lastRefreshAt: now,
      ticketExp: ticket.exp,
      alive: true,
      missedPings: 0,
      streams: new Map(),
      nextStreamId: 1,
      requests: 0,
      bytesIn: 0,
      bytesOut: 0,
      rateWindowStart: now,
      rateCount: 0,
    };
    byName.set(session.name, session);
    setHosts(session, ticket.hosts ?? []);
    log('session_open', { name: session.name, userId: session.userId, sessionId: session.id });

    ws.on('pong', () => {
      session.alive = true;
      session.missedPings = 0;
    });
    ws.on('message', (data: RawData, isBinary: boolean) => {
      // Any incoming frame proves the peer is alive even if a pong is delayed behind queued uploads.
      session.alive = true;
      session.missedPings = 0;
      try {
        const bytes = Array.isArray(data) ? Buffer.concat(data) : data instanceof ArrayBuffer ? new Uint8Array(data) : data;
        if (isBinary) handleFrame(session, bytes);
        else handleControl(session, Buffer.from(bytes).toString('utf8'));
      } catch (error) {
        const message = error instanceof ProtocolError ? error.message : 'internal error';
        log('protocol_error', { name: session.name, sessionId: session.id, message });
        sendControl(ws, { type: 'error', error: 'protocol_error', message });
        closeSession(session, CloseCode.PROTOCOL_ERROR, 'protocol error');
      }
    });
    ws.on('error', () => ws.terminate());
    ws.on('close', (code) => {
      log('session_close', { name: session.name, sessionId: session.id, code });
      closeSession(session, code, '');
    });

    sendControl(ws, { type: 'ready', url: publicUrl(session.name), sessionId: session.id, ticketExp: ticket.exp });
  }

  // ── liveness and ticket-refresh sweep ──────────────────────────────────────

  function sweep(now: number = Date.now()): void {
    for (const session of [...byName.values()]) {
      if (now - session.lastRefreshAt > config.ticketRefreshGraceMs) {
        log('session_ticket_expired', { name: session.name, sessionId: session.id });
        sendControl(session.ws, { type: 'error', error: 'ticket_expired', message: 'no valid ticket refresh in time' });
        closeSession(session, CloseCode.TICKET_EXPIRED, 'ticket expired');
        continue;
      }
      if (!session.alive) {
        if (++session.missedPings >= MAX_MISSED_PINGS) {
          log('session_dead', { name: session.name, sessionId: session.id });
          closeSession(session, 1011, 'no heartbeat');
          session.ws.terminate();
          continue;
        }
      } else {
        session.missedPings = 0;
      }
      session.alive = false;
      session.ws.ping();
    }
    for (const [ip, attempts] of connectAttempts) {
      if (now - attempts.windowStart >= 60_000) connectAttempts.delete(ip);
    }
    kills = kills.filter((kill) => kill.expiresAt > now);
  }

  // ── private management API ─────────────────────────────────────────────────

  const expectedAuth = createHash('sha256').update(`Bearer ${config.mgmtToken}`).digest();
  const authorized = (req: IncomingMessage): boolean =>
    timingSafeEqual(createHash('sha256').update(String(req.headers.authorization ?? '')).digest(), expectedAuth);

  const info = (s: Session): SessionInfo => ({
    sessionId: s.id,
    name: s.name,
    userId: s.userId,
    tunnelId: s.tunnelId,
    tokenId: s.tokenId,
    hosts: [...s.hosts],
    connectedAt: s.connectedAt,
    lastRefreshAt: s.lastRefreshAt,
    activeStreams: s.streams.size,
    requests: s.requests,
    bytesIn: s.bytesIn,
    bytesOut: s.bytesOut,
  });

  async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > 16 * 1024) throw new Error('body too large');
      chunks.push(chunk);
    }
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('body must be an object');
    return parsed as Record<string, unknown>;
  }

  async function handleMgmt(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const json = (status: number, body: unknown): void => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    if (!authorized(req)) return json(401, { error: 'unauthorized', message: 'missing or wrong management token' });
    const url = new URL(req.url ?? '/', 'http://relay.internal');
    const route = `${req.method} ${url.pathname}`;
    try {
      switch (route) {
        case 'GET /internal/health':
          return json(200, { ok: true, sessions: byName.size, streams: totalStreams, startedAt });
        case 'GET /internal/sessions': {
          const userId = url.searchParams.get('userId');
          const list = [...byName.values()].filter((s) => !userId || s.userId === userId).map(info);
          return json(200, { sessions: list });
        }
        case 'POST /internal/usage/drain': {
          const users = [...usage.entries()].map(([userId, u]) => ({ userId, ...u }));
          usage.clear();
          return json(200, { users });
        }
        case 'POST /internal/hosts': {
          // Applies a tunnel's custom-domain set at once (a domain was verified or removed), instead
          // of waiting for the client's next ticket refresh.
          const body = await readJson(req);
          const hosts = body.hosts;
          if (typeof body.tunnelId !== 'string' || !Array.isArray(hosts) || hosts.length > MAX_CUSTOM_HOSTS_PER_TUNNEL ||
              hosts.some((h) => typeof h !== 'string' || !h || h.length > 253)) {
            return json(400, { error: 'bad_request', message: 'give tunnelId and hosts (array of hostnames)' });
          }
          let updated = 0;
          for (const session of byName.values()) {
            if (session.tunnelId === body.tunnelId) {
              setHosts(session, (hosts as string[]).map((h) => h.toLowerCase()));
              updated++;
            }
          }
          return json(200, { updated });
        }
        case 'POST /internal/kill': {
          const body = await readJson(req);
          const { userId, tunnelId, tokenId } = body;
          // Why the control plane is closing these tunnels, so the client can tell its user the truth.
          const notice = KILL_NOTICES[typeof body.reason === 'string' ? body.reason : ''] ?? KILL_NOTICES.revoked!;
          if (![userId, tunnelId, tokenId].some((v) => typeof v === 'string' && v)) {
            return json(400, { error: 'bad_request', message: 'give userId, tunnelId or tokenId' });
          }
          const pick = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
          kills.push({
            userId: pick(userId),
            tunnelId: pick(tunnelId),
            tokenId: pick(tokenId),
            atSeconds: Math.floor(Date.now() / 1000),
            expiresAt: Date.now() + KILL_MEMORY_MS,
          });
          let killed = 0;
          for (const session of [...byName.values()]) {
            if (
              (typeof userId === 'string' && session.userId === userId) ||
              (typeof tunnelId === 'string' && session.tunnelId === tunnelId) ||
              (typeof tokenId === 'string' && session.tokenId === tokenId)
            ) {
              log('session_killed', { name: session.name, sessionId: session.id });
              sendControl(session.ws, { type: 'error', ...notice });
              closeSession(session, CloseCode.KILLED, 'closed by control plane');
              killed++;
            }
          }
          return json(200, { killed });
        }
        default:
          return json(404, { error: 'not_found', message: 'no such management route' });
      }
    } catch {
      return json(400, { error: 'bad_request', message: 'invalid request body' });
    }
  }

  // ── servers ────────────────────────────────────────────────────────────────

  const publicServer = createServer(handleRequest);
  publicServer.on('upgrade', handleUpgrade);
  publicServer.headersTimeout = 30_000;
  // Long uploads and slow responses are bounded by the per-stream idle timer instead.
  publicServer.requestTimeout = 0;
  publicServer.keepAliveTimeout = 95_000;

  const mgmtServer = createServer((req, res) => void handleMgmt(req, res));
  let sweepTimer: NodeJS.Timeout | null = null;

  const listenOn = (server: Server, port: number, host: string): Promise<number> =>
    new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        const address = server.address();
        resolve(typeof address === 'object' && address ? address.port : port);
      });
    });

  return {
    publicServer,
    mgmtServer,
    sweep,
    sessions: () => [...byName.values()].map(info),
    async listen({ publicPort, mgmtPort, host = '0.0.0.0' }) {
      const ports = {
        publicPort: await listenOn(publicServer, publicPort, host),
        mgmtPort: await listenOn(mgmtServer, mgmtPort, host),
      };
      sweepTimer = setInterval(() => sweep(), config.pingIntervalMs);
      sweepTimer.unref();
      return ports;
    },
    async close() {
      if (sweepTimer) clearInterval(sweepTimer);
      for (const session of [...byName.values()]) closeSession(session, CloseCode.GOING_AWAY, 'relay shutting down');
      for (const client of wss.clients) client.terminate();
      wss.close();
      publicServer.closeAllConnections();
      mgmtServer.closeAllConnections();
      await Promise.all([
        new Promise<void>((resolve) => publicServer.close(() => resolve())),
        new Promise<void>((resolve) => mgmtServer.close(() => resolve())),
      ]);
    },
  };
}
