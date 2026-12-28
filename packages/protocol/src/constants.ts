/** Major protocol version. Negotiated as the WebSocket subprotocol `exposeport.v<major>`. */
export const PROTOCOL_VERSION = 1;
export const SUBPROTOCOL = `exposeport.v${PROTOCOL_VERSION}`;
export const SUBPROTOCOL_RE = /^exposeport\.v(\d+)$/;

/** Path of the client WebSocket endpoint on the connect host. */
export const CONNECT_PATH = '/v1/connect';

/**
 * Optional client abilities, sent on the handshake as a comma-separated `ExposePort-Features` header.
 * The relay never sends a client something it did not announce, so adding one is a minor change.
 */
export const FEATURES_HEADER = 'exposeport-features';
export const FEATURE_WEBSOCKET = 'websocket';

/** Per-stream, per-direction flow-control window a sender starts with (bytes). */
export const INITIAL_WINDOW = 256 * 1024;
/** Largest payload a single DATA frame may carry (bytes). */
export const MAX_DATA_FRAME = 64 * 1024;

/** How often a client refreshes its ticket, and how long the relay tolerates no refresh. */
export const TICKET_REFRESH_INTERVAL_MS = 10 * 60 * 1000;
export const TICKET_REFRESH_GRACE_MS = 30 * 60 * 1000;

/** WebSocket close codes the relay uses. Clients must not auto-reconnect on the `final` ones. */
export const CloseCode = {
  /** Another connection for the same tunnel took over. Final. */
  REPLACED: 4000,
  /** Killed by the control plane (token revoked, tunnel deleted, account suspended). Final. */
  KILLED: 4001,
  /** No valid ticket refresh within the grace window. Reconnect with a fresh ticket. */
  TICKET_EXPIRED: 4002,
  /** The peer broke the protocol. Final. */
  PROTOCOL_ERROR: 4003,
  /** Relay is shutting down. Reconnect. */
  GOING_AWAY: 1001,
} as const;

export const FINAL_CLOSE_CODES: ReadonlySet<number> = new Set([
  CloseCode.REPLACED,
  CloseCode.KILLED,
  CloseCode.PROTOCOL_ERROR,
]);

/** Error codes returned as `{ error, message }` by the relay handshake and the control-plane API. */
export type ErrorCode =
  | 'unauthorized'
  | 'ticket_invalid'
  | 'ticket_expired'
  | 'unsupported_protocol'
  | 'tunnel_limit'
  | 'name_taken'
  | 'name_invalid'
  | 'name_reserved'
  | 'name_limit'
  | 'account_suspended'
  | 'tunnel_released'
  | 'tunnel_closed'
  | 'domain_taken'
  | 'domain_invalid'
  | 'domain_limit'
  | 'rate_limited'
  | 'not_found'
  | 'bad_request'
  | 'relay_unavailable';

/** Control messages are WebSocket TEXT frames carrying one JSON object. */
export type ControlMessage =
  | { type: 'ready'; url: string; sessionId: string; ticketExp: number }
  | { type: 'refresh'; ticket: string }
  | { type: 'refreshed'; ticketExp: number }
  | { type: 'error'; error: ErrorCode | string; message: string };
