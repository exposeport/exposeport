import { EventEmitter } from 'node:events';
import { request as httpRequest, type ClientRequest, type OutgoingHttpHeaders } from 'node:http';
import type { Socket } from 'node:net';
import WebSocket, { type RawData } from 'ws';
import {
  decodeFrame,
  encodeFrame,
  encodeJsonFrame,
  encodeWindow,
  FEATURE_WEBSOCKET,
  FEATURES_HEADER,
  FINAL_CLOSE_CODES,
  CloseCode,
  CONNECTION_HIGH_WATER_MARK,
  FrameType,
  parseRequestHead,
  parseWindow,
  pumpSocket,
  ReceiveWindow,
  SendGate,
  SendWindow,
  stripHopByHop,
  SUBPROTOCOL,
  TICKET_REFRESH_INTERVAL_MS,
  type ControlMessage,
  type HeaderList,
} from '@exposeport/protocol';
import { apiTicketProvider, DEFAULT_API_URL, type TicketProvider } from './api.js';
import { ExposePortError, isFinalError } from './errors.js';
import { headerPairs, type Inspector, type Recording } from './inspector.js';

export interface ConnectOptions {
  /** Local port to forward public requests to. */
  port: number;
  /** Local host to forward to. Default `127.0.0.1`. */
  host?: string;
  /** Rewrite the HTTP `Host` header sent to the local service (`"rewrite"` uses `<host>:<port>`). */
  hostHeader?: string;
  /** Tunnel name (`<name>.exposeport.com`). Omit for a random one. */
  name?: string;
  /** API token (`xp_...`). Falls back to the `EXPOSEPORT_TOKEN` environment variable. */
  token?: string;
  /** Control-plane base URL. Falls back to `EXPOSEPORT_API_URL`, then https://exposeport.com. */
  apiUrl?: string;
  /** Captures requests and responses in memory, on this machine only. Off when omitted. */
  inspector?: Inspector;
  /** Reconnect automatically after a dropped connection. Default true. */
  reconnect?: boolean;
  /** Advanced/testing: supply tickets directly instead of calling the control plane. */
  ticketProvider?: TicketProvider;
  /** Advanced/testing: override the ticket refresh interval in milliseconds. */
  refreshIntervalMs?: number;
}

export interface RequestEvent {
  method: string;
  path: string;
  /** Status the local service answered with, or 502 when it could not be reached. */
  status: number;
  durationMs: number;
}

export interface TunnelEvents {
  /** One public request finished. For a WebSocket: it was accepted (status 101) or refused. */
  request: [event: RequestEvent];
  /** The relay connection dropped; a reconnect follows unless `close` is emitted. */
  disconnect: [reason: string];
  /** The tunnel is back online at the same URL. */
  reconnect: [];
  /** The tunnel is permanently closed. `error` is set when it was not closed by `close()`. */
  close: [error?: ExposePortError];
}

export interface Tunnel {
  /** Public URL, e.g. `https://demo.exposeport.com`. */
  readonly url: string;
  readonly name: string;
  /** True while connected to the relay. */
  readonly online: boolean;
  /** Stops the tunnel. The name stays reserved to your account. */
  close(): Promise<void>;
  on<E extends keyof TunnelEvents>(event: E, listener: (...args: TunnelEvents[E]) => void): this;
  once<E extends keyof TunnelEvents>(event: E, listener: (...args: TunnelEvents[E]) => void): this;
  off<E extends keyof TunnelEvents>(event: E, listener: (...args: TunnelEvents[E]) => void): this;
}

interface LocalStream {
  id: number;
  local: ClientRequest;
  /** The local connection once a WebSocket was accepted on this stream. */
  socket: Socket | null;
  /** For an accepted WebSocket: which sides have finished sending. */
  callerEnded: boolean;
  localEnded: boolean;
  reported: boolean;
  recording: Recording | undefined;
  send: SendWindow;
  recv: ReceiveWindow;
  startedAt: number;
  method: string;
  path: string;
  done: boolean;
}

const BACKOFF_MIN_MS = 500;
const BACKOFF_MAX_MS = 30_000;
/** The relay pings every 20 s; this long without any traffic means the connection is dead. */
const SILENCE_TIMEOUT_MS = 70_000;

class TunnelImpl extends EventEmitter implements Tunnel {
  url = '';
  name = '';
  online = false;
  private ws: WebSocket | null = null;
  private readonly sendGate = new SendGate(
    () => this.ws !== null && this.ws.readyState === WebSocket.OPEN && this.ws.bufferedAmount >= CONNECTION_HIGH_WATER_MARK,
  );
  private streams = new Map<number, LocalStream>();
  private stopped = false;
  private attempt = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private refreshTimer: NodeJS.Timeout | null = null;
  private silenceTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly options: Required<Pick<ConnectOptions, 'port' | 'host' | 'reconnect'>> & {
      refreshIntervalMs: number;
      hostHeader?: string;
      inspector?: Inspector;
    },
    private readonly tickets: TicketProvider,
    private requestedName: string | undefined,
  ) {
    super();
  }

  /** Opens one relay connection. Resolves on `ready`, rejects if the handshake fails. */
  async open(): Promise<void> {
    const grant = await this.tickets(this.requestedName);
    // Keep the granted name so reconnects come back at the same URL, also for generated names.
    this.requestedName = grant.name;
    this.name = grant.name;
    this.url = grant.publicUrl;
    if (this.stopped) throw new ExposePortError('closed', 'tunnel was closed');

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const settle = (error?: ExposePortError): void => {
        if (settled) return;
        settled = true;
        if (error) reject(error);
        else resolve();
      };
      const ws = new WebSocket(grant.connectUrl, [SUBPROTOCOL], {
        headers: { authorization: `Bearer ${grant.ticket}`, [FEATURES_HEADER]: FEATURE_WEBSOCKET },
        perMessageDeflate: false,
        maxPayload: 1024 * 1024,
        handshakeTimeout: 20_000,
      });
      this.ws = ws;
      let lastControlError: ExposePortError | null = null;

      ws.on('unexpected-response', (_req, res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          let body: { error?: string; message?: string } = {};
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
          } catch {
            // A proxy answered instead of the relay.
          }
          settle(new ExposePortError(
            body.error ?? 'relay_unavailable',
            body.message ?? `The relay refused the connection (HTTP ${res.statusCode}).`,
            res.statusCode,
          ));
          ws.terminate();
        });
      });
      ws.on('error', (error) => {
        settle(new ExposePortError('relay_unavailable', `Could not connect to the relay: ${error.message}`));
      });
      ws.on('ping', () => this.heardFromRelay());
      ws.on('message', (data: RawData, isBinary: boolean) => {
        this.heardFromRelay();
        const bytes = Array.isArray(data) ? Buffer.concat(data) : data instanceof ArrayBuffer ? new Uint8Array(data) : data;
        if (isBinary) {
          try {
            this.onFrame(bytes);
          } catch {
            ws.close(CloseCode.PROTOCOL_ERROR, 'protocol error');
          }
          return;
        }
        let message: ControlMessage;
        try {
          message = JSON.parse(Buffer.from(bytes).toString('utf8')) as ControlMessage;
        } catch {
          return;
        }
        if (message.type === 'ready') {
          this.url = message.url || this.url;
          this.online = true;
          this.attempt = 0;
          this.scheduleRefresh();
          settle();
        } else if (message.type === 'error') {
          lastControlError = new ExposePortError(message.error, message.message);
        }
      });
      ws.on('close', (code, reasonBuffer) => {
        const reason = reasonBuffer.toString('utf8') || `connection closed (${code})`;
        const wasOnline = this.online;
        this.teardownConnection(reason);
        const error = lastControlError ?? new ExposePortError(closeCodeName(code), reason);
        settle(error);
        if (this.stopped) return;
        if (!wasOnline) return; // The caller of open() handles a failed handshake.
        if (FINAL_CLOSE_CODES.has(code) || !this.options.reconnect) {
          // No reconnect will follow, so report only `close`.
          this.finish(error);
        } else {
          this.emit('disconnect', reason);
          this.scheduleReconnect();
        }
      });
    });
  }

  private heardFromRelay(): void {
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    this.silenceTimer = setTimeout(() => this.ws?.terminate(), SILENCE_TIMEOUT_MS);
    this.silenceTimer.unref();
  }

  private scheduleRefresh(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => void this.refresh(), this.options.refreshIntervalMs);
    this.refreshTimer.unref();
  }

  private async refresh(): Promise<void> {
    if (this.stopped || !this.online) return;
    try {
      const grant = await this.tickets(this.requestedName);
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'refresh', ticket: grant.ticket } satisfies ControlMessage));
      }
    } catch (error) {
      if (isFinalError(error)) {
        // The account or token can no longer hold this tunnel: stop instead of waiting to be dropped.
        this.finish(error as ExposePortError);
        return;
      }
      // Control plane briefly unreachable: the relay's grace window covers this, try again next round.
    }
    this.scheduleRefresh();
  }

  private scheduleReconnect(): void {
    const ceiling = Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** this.attempt);
    const delay = ceiling / 2 + Math.random() * (ceiling / 2);
    this.attempt++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.open().then(
        () => this.emit('reconnect'),
        (error: unknown) => {
          if (this.stopped) return;
          if (isFinalError(error)) this.finish(error as ExposePortError);
          else this.scheduleReconnect();
        },
      );
    }, delay);
  }

  private teardownConnection(reason: string): void {
    this.online = false;
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    this.refreshTimer = this.silenceTimer = null;
    this.sendGate.drain(true);
    for (const stream of [...this.streams.values()]) {
      stream.done = true;
      if (stream.recording && !stream.reported) {
        stream.recording.error = 'the tunnel connection was lost';
        stream.recording.finish(502);
      }
      stream.send.close(new Error(reason));
      stream.local.destroy();
      stream.socket?.destroy();
    }
    this.streams.clear();
  }

  private finish(error?: ExposePortError): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.teardownConnection('closed');
    this.ws?.close(1000, 'client closing');
    this.emit('close', error);
  }

  async close(): Promise<void> {
    const ws = this.ws;
    this.finish();
    if (ws && ws.readyState !== WebSocket.CLOSED) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          ws.terminate();
          resolve();
        }, 2000);
        ws.once('close', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }

  // ── streams ────────────────────────────────────────────────────────────────

  private sendFrame(frame: Uint8Array): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(frame, { binary: true }, () => this.sendGate.drain());
    }
  }

  private endStream(stream: LocalStream, status: number): void {
    if (stream.done) return;
    stream.done = true;
    this.streams.delete(stream.id);
    this.report(stream, status);
  }

  private report(stream: LocalStream, status: number): void {
    if (stream.reported) return;
    stream.reported = true;
    stream.recording?.finish(status);
    this.emit('request', {
      method: stream.method,
      path: stream.path,
      status,
      durationMs: Date.now() - stream.startedAt,
    } satisfies RequestEvent);
  }

  private onFrame(data: Uint8Array): void {
    const frame = decodeFrame(data);
    if (frame.type === FrameType.OPEN) {
      this.openStream(frame.streamId, frame.payload);
      return;
    }
    const stream = this.streams.get(frame.streamId);
    if (!stream) return;
    switch (frame.type) {
      case FrameType.DATA: {
        const size = frame.payload.length;
        stream.recv.received(size);
        if (!stream.socket) stream.recording?.requestBody.add(frame.payload);
        (stream.socket ?? stream.local).write(frame.payload, () => {
          if (!stream.done) stream.recv.consumed(size);
        });
        return;
      }
      case FrameType.END:
        if (stream.socket) {
          stream.callerEnded = true;
          stream.socket.end();
          if (stream.localEnded) this.endStream(stream, 101);
        } else {
          if (stream.recording) stream.recording.requestComplete = true;
          stream.local.end();
        }
        return;
      case FrameType.WINDOW:
        stream.send.addCredit(parseWindow(frame.payload));
        return;
      case FrameType.RESET:
        stream.send.close(new Error('reset by relay'));
        stream.local.destroy();
        stream.socket?.destroy();
        this.endStream(stream, 499);
        return;
      default:
        return;
    }
  }

  private openStream(id: number, payload: Uint8Array): void {
    const head = parseRequestHead(payload);
    const headers: OutgoingHttpHeaders = {};
    const rawForwarded = stripHopByHop(head.headers);
    const forwarded: HeaderList = this.options.hostHeader
      ? [...rawForwarded.filter(([name]) => name.toLowerCase() !== 'host'), ['host', this.options.hostHeader]]
      : rawForwarded;
    for (const [name, value] of forwarded) {
      const existing = headers[name];
      if (existing === undefined) headers[name] = value;
      else headers[name] = Array.isArray(existing) ? [...existing, value] : [String(existing), value];
    }

    if (head.upgrade) {
      // Hop-by-hop, so not part of the forwarded headers: this hop asks for the upgrade itself.
      headers.Connection = 'Upgrade';
      headers.Upgrade = head.upgrade;
    }

    const local = httpRequest({
      host: this.options.host,
      port: this.options.port,
      method: head.method,
      path: head.path,
      headers,
      // One upstream request per stream; the local server's keep-alive is not our concern.
      agent: false,
    });
    const stream: LocalStream = {
      id,
      local,
      socket: null,
      callerEnded: false,
      localEnded: false,
      reported: false,
      recording: this.options.inspector?.record(
        { ...head, headers: forwarded },
        { host: this.options.host, port: this.options.port },
      ),
      send: new SendWindow((chunk) => this.sendFrame(encodeFrame(FrameType.DATA, id, chunk)), this.sendGate),
      recv: new ReceiveWindow((credit) => this.sendFrame(encodeWindow(id, credit))),
      startedAt: Date.now(),
      method: head.method,
      path: head.path,
      done: false,
    };
    this.streams.set(id, stream);

    let responded = false;
    if (head.upgrade) {
      local.on('upgrade', (res, socket: Socket, early) => {
        if (stream.done) return void socket.destroy();
        responded = true;
        stream.socket = socket;
        socket.setNoDelay(true);
        socket.on('error', () => socket.destroy());
        socket.on('close', () => {
          if (stream.done) return;
          // After a clean end this socket closes by itself; END was already sent and must not be cut short.
          if (stream.localEnded) return this.endStream(stream, 101);
          this.sendFrame(encodeJsonFrame(FrameType.RESET, id, { code: 'local_error', message: 'local connection closed' }));
          stream.send.close(new Error('local connection closed'));
          this.endStream(stream, 101);
        });
        const upgradeHeaders = stripHopByHop(headerPairs(res));
        if (stream.recording) stream.recording.responseHeaders = upgradeHeaders;
        this.sendFrame(encodeJsonFrame(FrameType.HEAD, id, { status: 101, headers: upgradeHeaders }));
        this.report(stream, 101);
        if (early.length > 0) socket.unshift(early);
        pumpSocket(socket, stream.send, () => {}, () => {
          if (stream.done) return;
          stream.localEnded = true;
          this.sendFrame(encodeFrame(FrameType.END, id));
          if (stream.callerEnded) this.endStream(stream, 101);
        });
      });
      // The relay sends no body for an upgrade request, so no END follows OPEN.
      local.end();
    }
    local.on('response', (res) => {
      responded = true;
      const status = res.statusCode ?? 502;
      const responseHeaders = stripHopByHop(headerPairs(res));
      if (stream.recording) stream.recording.responseHeaders = responseHeaders;
      this.sendFrame(encodeJsonFrame(FrameType.HEAD, id, { status, headers: responseHeaders }));
      void (async () => {
        try {
          for await (const chunk of res as AsyncIterable<Buffer>) {
            stream.recording?.responseBody.add(chunk);
            await stream.send.write(chunk);
          }
          if (!stream.done) this.sendFrame(encodeFrame(FrameType.END, id));
          this.endStream(stream, status);
        } catch {
          res.destroy();
          if (!stream.done) {
            this.sendFrame(encodeJsonFrame(FrameType.RESET, id, { code: 'local_error', message: 'local response failed' }));
            this.endStream(stream, status);
          }
        }
      })();
    });
    local.on('error', (error: NodeJS.ErrnoException) => {
      if (stream.done || responded) return;
      const unreachable = ['ECONNREFUSED', 'EHOSTUNREACH', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNRESET'].includes(error.code ?? '');
      if (stream.recording) stream.recording.error = error.message || String(error.code);
      this.sendFrame(encodeJsonFrame(FrameType.RESET, id, {
        code: unreachable ? 'local_unreachable' : 'local_error',
        message: unreachable
          ? `nothing is listening on ${this.options.host}:${this.options.port}`
          : 'the local request failed',
      }));
      stream.send.close(error);
      this.endStream(stream, 502);
    });
  }
}

function closeCodeName(code: number): string {
  switch (code) {
    case CloseCode.REPLACED: return 'replaced';
    case CloseCode.KILLED: return 'unauthorized';
    case CloseCode.TICKET_EXPIRED: return 'ticket_expired';
    case CloseCode.PROTOCOL_ERROR: return 'protocol_error';
    default: return 'disconnected';
  }
}

export function resolveHostHeader(value: string | undefined, host: string, port: number): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (!trimmed || /[\s\x00-\x1f\x7f]/.test(trimmed)) {
    throw new ExposePortError('bad_request', 'hostHeader must be "rewrite" or a valid Host header value');
  }
  if (trimmed.toLowerCase() === 'rewrite') {
    const target = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
    return `${target}:${port}`;
  }
  return trimmed;
}

/**
 * Opens a tunnel from a public URL to a local HTTP port.
 *
 * Resolves once the tunnel is online. Rejects with an `ExposePortError` (see `.code`) if the first
 * connection fails; after that the tunnel reconnects by itself and reports through its events.
 */
export async function connect(options: ConnectOptions): Promise<Tunnel> {
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) {
    throw new ExposePortError('bad_request', `port must be an integer between 1 and 65535, got ${options.port}`);
  }
  const host = options.host ?? '127.0.0.1';
  const hostHeader = resolveHostHeader(options.hostHeader, host, options.port);
  let tickets = options.ticketProvider;
  if (!tickets) {
    const token = options.token ?? process.env.EXPOSEPORT_TOKEN;
    if (!token) {
      throw new ExposePortError('unauthorized', 'No API token. Run `exposeport login` or set EXPOSEPORT_TOKEN.');
    }
    tickets = apiTicketProvider(options.apiUrl ?? process.env.EXPOSEPORT_API_URL ?? DEFAULT_API_URL, token);
  }
  const tunnel = new TunnelImpl(
    {
      port: options.port,
      host,
      hostHeader,
      reconnect: options.reconnect ?? true,
      inspector: options.inspector,
      refreshIntervalMs: options.refreshIntervalMs ?? TICKET_REFRESH_INTERVAL_MS,
    },
    tickets,
    options.name,
  );
  await tunnel.open();
  return tunnel;
}
