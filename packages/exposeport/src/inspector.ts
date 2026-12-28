import { randomBytes } from 'node:crypto';
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { brotliDecompressSync, constants, gunzipSync, inflateSync } from 'node:zlib';
import type { HeaderList } from '@exposeport/protocol';
import { ExposePortError } from './errors.js';
import { inspectorPage } from './inspector-page.js';

export interface InspectorOptions {
  /** How many exchanges to keep; the oldest go first. Default 100. */
  maxExchanges?: number;
  /** How much of each request and response body to keep. Default 256 KB. */
  maxBodyBytes?: number;
}

export interface ExchangeSummary {
  id: number;
  method: string;
  path: string;
  /** Null while the exchange is still running. */
  status: number | null;
  startedAt: number;
  durationMs: number | null;
  /** Set when this exchange is a replay of an earlier one. */
  replayOf: number | null;
}

export interface CapturedBody {
  /** Bytes that went through, also when only part of them was kept. */
  size: number;
  truncated: boolean;
  /** The kept part as text, decompressed. Null when it is not text. */
  text: string | null;
}

export interface ExchangeDetail extends ExchangeSummary {
  requestHeaders: HeaderList;
  requestBody: CapturedBody;
  responseHeaders: HeaderList;
  responseBody: CapturedBody;
  error: string | null;
  /** Why this request cannot be replayed, or null when it can. */
  replayBlocked: string | null;
}

interface Target {
  host: string;
  port: number;
}

class BodyCapture {
  private readonly chunks: Buffer[] = [];
  private kept = 0;
  size = 0;

  constructor(private readonly limit: number) {}

  add(chunk: Uint8Array): void {
    this.size += chunk.length;
    const room = this.limit - this.kept;
    if (room <= 0) return;
    // Copy: the chunk is a view into a larger network buffer that must not be kept alive.
    const part = Buffer.from(chunk.subarray(0, room));
    this.chunks.push(part);
    this.kept += part.length;
  }

  get truncated(): boolean {
    return this.size > this.kept;
  }

  bytes(): Buffer {
    return Buffer.concat(this.chunks);
  }

  describe(headers: HeaderList): CapturedBody {
    const encoding = headers.find(([name]) => name.toLowerCase() === 'content-encoding')?.[1].trim().toLowerCase();
    return { size: this.size, truncated: this.truncated, text: toText(this.bytes(), encoding) };
  }
}

/** Body text for display, or null when it is binary or cannot be decoded. */
function toText(bytes: Buffer, encoding: string | undefined): string | null {
  try {
    // The limit stops a small compressed body from expanding without bound; the flush mode accepts a
    // body that was cut off by the capture limit.
    const limit = { maxOutputLength: 2 * 1024 * 1024 };
    let plain = bytes;
    if (bytes.length > 0) {
      if (encoding === 'gzip' || encoding === 'x-gzip') plain = gunzipSync(bytes, { ...limit, finishFlush: constants.Z_SYNC_FLUSH });
      else if (encoding === 'deflate') plain = inflateSync(bytes, { ...limit, finishFlush: constants.Z_SYNC_FLUSH });
      else if (encoding === 'br') plain = brotliDecompressSync(bytes, { ...limit, finishFlush: constants.BROTLI_OPERATION_FLUSH });
      else if (encoding && encoding !== 'identity') return null;
    }
    // `stream` tolerates a character split by the capture limit.
    const text = new TextDecoder('utf-8', { fatal: true }).decode(plain, { stream: true });
    return text.includes('\0') ? null : text;
  } catch {
    return null;
  }
}

/** One request being captured. The tunnel client calls these as bytes pass by. */
export class Recording {
  readonly startedAt = Date.now();
  readonly requestBody: BodyCapture;
  readonly responseBody: BodyCapture;
  requestComplete = false;
  responseHeaders: HeaderList = [];
  status: number | null = null;
  durationMs: number | null = null;
  error: string | null = null;

  constructor(
    readonly id: number,
    readonly head: { method: string; path: string; headers: HeaderList; upgrade?: string },
    readonly target: Target,
    readonly replayOf: number | null,
    maxBodyBytes: number,
  ) {
    this.requestBody = new BodyCapture(maxBodyBytes);
    this.responseBody = new BodyCapture(maxBodyBytes);
  }

  finish(status: number): void {
    this.status = status;
    this.durationMs = Date.now() - this.startedAt;
  }

  get replayBlocked(): string | null {
    if (this.head.upgrade) return 'WebSocket connections cannot be replayed.';
    if (!this.requestComplete) return 'The request body has not arrived completely.';
    if (this.requestBody.truncated) return 'The request body was too large to keep.';
    return null;
  }

  summary(): ExchangeSummary {
    return {
      id: this.id,
      method: this.head.method,
      path: this.head.path,
      status: this.status,
      startedAt: this.startedAt,
      durationMs: this.durationMs,
      replayOf: this.replayOf,
    };
  }

  detail(): ExchangeDetail {
    return {
      ...this.summary(),
      requestHeaders: this.head.headers,
      requestBody: this.requestBody.describe(this.head.headers),
      responseHeaders: this.responseHeaders,
      responseBody: this.responseBody.describe(this.responseHeaders),
      error: this.error,
      replayBlocked: this.replayBlocked,
    };
  }
}

/**
 * Keeps recent requests in memory, on this machine only, and can send one to the local service again.
 * Pass it to `connect({ inspector })`. `listen()` adds a web page for it on 127.0.0.1.
 */
export class Inspector {
  /** Address of the web page, once `listen()` has resolved. */
  url: string | null = null;
  private readonly maxExchanges: number;
  private readonly maxBodyBytes: number;
  private readonly recordings = new Map<number, Recording>();
  private nextId = 1;
  private server: Server | null = null;

  constructor(options: InspectorOptions = {}) {
    this.maxExchanges = options.maxExchanges ?? 100;
    this.maxBodyBytes = options.maxBodyBytes ?? 256 * 1024;
  }

  /** Called by the tunnel client for every request. */
  record(head: Recording['head'], target: Target, replayOf: number | null = null): Recording {
    const recording = new Recording(this.nextId++, head, target, replayOf, this.maxBodyBytes);
    this.recordings.set(recording.id, recording);
    if (this.recordings.size > this.maxExchanges) this.recordings.delete(this.recordings.keys().next().value!);
    return recording;
  }

  /** Newest first. */
  list(): ExchangeSummary[] {
    return [...this.recordings.values()].reverse().map((r) => r.summary());
  }

  get(id: number): ExchangeDetail | undefined {
    return this.recordings.get(id)?.detail();
  }

  clear(): void {
    this.recordings.clear();
  }

  /** Sends a captured request to the local service again. Resolves with the new exchange when it is done. */
  async replay(id: number): Promise<ExchangeDetail> {
    const original = this.recordings.get(id);
    if (!original) throw new ExposePortError('not_found', `No captured request ${id}.`);
    if (original.replayBlocked) throw new ExposePortError('bad_request', original.replayBlocked);

    const body = original.requestBody.bytes();
    const copy = this.record(original.head, original.target, original.id);
    copy.requestBody.add(body);
    copy.requestComplete = true;
    await new Promise<void>((resolve) => {
      const fail = (error: Error): void => {
        copy.error = error.message;
        if (copy.status === null) copy.finish(502);
        resolve();
      };
      const request = httpRequest({
        host: original.target.host,
        port: original.target.port,
        method: original.head.method,
        path: original.head.path,
        headers: original.head.headers.flat(),
        agent: false,
        timeout: 30_000,
      });
      request.on('timeout', () => request.destroy(new Error('the local service did not answer in time')));
      request.on('error', fail);
      request.on('response', (response) => {
        copy.responseHeaders = headerPairs(response);
        response.on('data', (chunk: Buffer) => copy.responseBody.add(chunk));
        response.on('error', fail);
        response.on('end', () => {
          copy.finish(response.statusCode ?? 502);
          resolve();
        });
      });
      request.end(body);
    });
    return copy.detail();
  }

  /** Serves the web page on 127.0.0.1. Rejects with the socket error if the port is taken. */
  async listen(port: number): Promise<string> {
    if (this.server) throw new ExposePortError('bad_request', 'the inspector is already listening');
    const server = createServer((req, res) => {
      this.handle(req, res).catch((error: unknown) => {
        const known = error instanceof ExposePortError;
        sendJson(res, known ? (error.code === 'not_found' ? 404 : 400) : 500, {
          error: known ? error.code : 'internal_error',
          message: error instanceof Error ? error.message : String(error),
        });
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });
    const address = server.address();
    this.server = server;
    this.url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : port}`;
    return this.url;
  }

  async close(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.url = null;
    if (!server) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Captured requests hold credentials, and replay acts on the local service, so other web sites must
    // not reach this server. The Host check defeats DNS rebinding (and a tunnel pointed at this port);
    // the custom header on writes cannot be sent cross-origin without a preflight, which is never granted.
    const port = this.url ? new URL(this.url).port : '';
    const host = req.headers.host;
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
      return sendJson(res, 403, { error: 'forbidden', message: 'open the inspector at its 127.0.0.1 address' });
    }
    const origin = req.headers.origin;
    const isRead = req.method === 'GET';
    if ((origin && origin !== `http://${host}`) || (!isRead && req.headers['x-exposeport-inspector'] !== '1')) {
      return sendJson(res, 403, { error: 'forbidden', message: 'cross-origin request refused' });
    }

    const path = (req.url ?? '/').split('?')[0]!;
    if (isRead && path === '/') {
      const nonce = randomBytes(16).toString('base64');
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
        'x-content-type-options': 'nosniff',
        'content-security-policy':
          `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; ` +
          "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      });
      res.end(inspectorPage(nonce));
      return;
    }
    if (path === '/api/requests') {
      if (isRead) return sendJson(res, 200, { requests: this.list() });
      if (req.method === 'DELETE') {
        this.clear();
        return sendJson(res, 200, { cleared: true });
      }
    }
    const match = /^\/api\/requests\/(\d+)(\/replay)?$/.exec(path);
    if (match && isRead && !match[2]) {
      const detail = this.get(Number(match[1]));
      if (detail) return sendJson(res, 200, detail);
    }
    if (match?.[2] && req.method === 'POST') return sendJson(res, 200, await this.replay(Number(match[1])));
    sendJson(res, 404, { error: 'not_found', message: 'no such page or request' });
  }
}

export function headerPairs(res: IncomingMessage): HeaderList {
  const pairs: HeaderList = [];
  for (let i = 0; i + 1 < res.rawHeaders.length; i += 2) pairs.push([res.rawHeaders[i]!, res.rawHeaders[i + 1]!]);
  return pairs;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(JSON.stringify(body));
}
