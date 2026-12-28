import { MAX_DATA_FRAME } from './constants.js';

/**
 * Stream frames are WebSocket BINARY messages:
 *
 *   byte 0      frame type
 *   bytes 1..4  stream id, unsigned 32-bit big-endian (never 0)
 *   bytes 5..   payload
 */
export const FrameType = {
  /** relay → client. Payload: JSON RequestHead. Opens a stream for one public HTTP request. */
  OPEN: 1,
  /** client → relay. Payload: JSON ResponseHead. */
  HEAD: 2,
  /** both ways. Payload: raw body bytes (≤ MAX_DATA_FRAME). Consumes flow-control credit. */
  DATA: 3,
  /** both ways. Empty payload. The sender's body is complete. */
  END: 4,
  /** both ways. Payload: JSON ResetInfo. The stream is aborted. */
  RESET: 5,
  /** both ways. Payload: unsigned 32-bit big-endian credit to add to the peer's send window. */
  WINDOW: 6,
} as const;
export type FrameType = (typeof FrameType)[keyof typeof FrameType];

const KNOWN_TYPES: ReadonlySet<number> = new Set(Object.values(FrameType));
const HEADER_LEN = 5;

export interface Frame {
  type: FrameType;
  streamId: number;
  payload: Uint8Array;
}

/** Header list as ordered pairs, so repeated headers (Set-Cookie) survive. */
export type HeaderList = [name: string, value: string][];

export interface RequestHead {
  method: string;
  /** Path and query, e.g. `/hooks/stripe?x=1`. */
  path: string;
  headers: HeaderList;
  /**
   * Set when the caller asks for a WebSocket. A `HEAD` with status 101 accepts it; from then on DATA
   * carries the raw bytes of the upgraded connection both ways. Any other status is a normal response.
   */
  upgrade?: 'websocket';
}

export interface ResponseHead {
  status: number;
  headers: HeaderList;
}

export interface ResetInfo {
  /** Machine-readable reason, e.g. `local_unreachable`, `client_aborted`, `timeout`. */
  code: string;
  message: string;
}

export class ProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProtocolError';
  }
}

export function encodeFrame(type: FrameType, streamId: number, payload?: Uint8Array): Uint8Array {
  if (!Number.isInteger(streamId) || streamId <= 0 || streamId > 0xffffffff) {
    throw new ProtocolError(`invalid stream id ${streamId}`);
  }
  const body = payload ?? new Uint8Array(0);
  if (type === FrameType.DATA && body.length > MAX_DATA_FRAME) {
    throw new ProtocolError(`DATA payload ${body.length} exceeds ${MAX_DATA_FRAME}`);
  }
  const out = new Uint8Array(HEADER_LEN + body.length);
  out[0] = type;
  new DataView(out.buffer).setUint32(1, streamId, false);
  out.set(body, HEADER_LEN);
  return out;
}

export function decodeFrame(data: Uint8Array): Frame {
  if (data.length < HEADER_LEN) throw new ProtocolError('frame shorter than header');
  const type = data[0]!;
  if (!KNOWN_TYPES.has(type)) throw new ProtocolError(`unknown frame type ${type}`);
  const streamId = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(1, false);
  if (streamId === 0) throw new ProtocolError('stream id 0 is reserved');
  const payload = data.subarray(HEADER_LEN);
  if (type === FrameType.DATA && payload.length > MAX_DATA_FRAME) {
    throw new ProtocolError('DATA frame too large');
  }
  return { type: type as FrameType, streamId, payload };
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export const encodeJsonFrame = (type: FrameType, streamId: number, value: unknown): Uint8Array =>
  encodeFrame(type, streamId, encoder.encode(JSON.stringify(value)));

function parseJson(payload: Uint8Array): unknown {
  try {
    return JSON.parse(decoder.decode(payload));
  } catch {
    throw new ProtocolError('payload is not valid JSON');
  }
}

function parseHeaders(value: unknown): HeaderList {
  if (!Array.isArray(value)) throw new ProtocolError('headers must be an array');
  return value.map((pair) => {
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string' || typeof pair[1] !== 'string') {
      throw new ProtocolError('header must be a [name, value] string pair');
    }
    return [pair[0], pair[1]] as [string, string];
  });
}

export function parseRequestHead(payload: Uint8Array): RequestHead {
  const v = parseJson(payload) as Record<string, unknown> | null;
  if (!v || typeof v.method !== 'string' || typeof v.path !== 'string' || !v.path.startsWith('/')) {
    throw new ProtocolError('invalid request head');
  }
  if (v.upgrade !== undefined && v.upgrade !== 'websocket') throw new ProtocolError('unsupported upgrade');
  return {
    method: v.method,
    path: v.path,
    headers: parseHeaders(v.headers),
    ...(v.upgrade ? { upgrade: v.upgrade } : {}),
  };
}

export function parseResponseHead(payload: Uint8Array): ResponseHead {
  const v = parseJson(payload) as Record<string, unknown> | null;
  if (!v || typeof v.status !== 'number' || !Number.isInteger(v.status) || v.status < 100 || v.status > 599) {
    throw new ProtocolError('invalid response head');
  }
  return { status: v.status, headers: parseHeaders(v.headers) };
}

export function parseResetInfo(payload: Uint8Array): ResetInfo {
  if (payload.length === 0) return { code: 'reset', message: 'stream reset' };
  const v = parseJson(payload) as Record<string, unknown> | null;
  return {
    code: typeof v?.code === 'string' ? v.code : 'reset',
    message: typeof v?.message === 'string' ? v.message : 'stream reset',
  };
}

export function encodeWindow(streamId: number, credit: number): Uint8Array {
  if (!Number.isInteger(credit) || credit <= 0 || credit > 0xffffffff) {
    throw new ProtocolError(`invalid window credit ${credit}`);
  }
  const payload = new Uint8Array(4);
  new DataView(payload.buffer).setUint32(0, credit, false);
  return encodeFrame(FrameType.WINDOW, streamId, payload);
}

export function parseWindow(payload: Uint8Array): number {
  if (payload.length !== 4) throw new ProtocolError('WINDOW payload must be 4 bytes');
  const credit = new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(0, false);
  if (credit === 0) throw new ProtocolError('WINDOW credit must be positive');
  return credit;
}

/** Headers that describe one hop and must never be forwarded through the tunnel. */
export const HOP_BY_HOP_HEADERS: ReadonlySet<string> = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

export function stripHopByHop(headers: HeaderList): HeaderList {
  // Headers named by `Connection:` are hop-by-hop too.
  const named = new Set<string>();
  for (const [name, value] of headers) {
    if (name.toLowerCase() === 'connection') {
      for (const token of value.split(',')) named.add(token.trim().toLowerCase());
    }
  }
  return headers.filter(([name]) => {
    const lower = name.toLowerCase();
    return !HOP_BY_HOP_HEADERS.has(lower) && !named.has(lower);
  });
}
