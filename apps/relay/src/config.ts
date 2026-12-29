import type { KeyObject } from 'node:crypto';
import { loadTicketPublicKey, TICKET_REFRESH_GRACE_MS } from '@exposeport/protocol';

export interface RelayConfig {
  /** Tunnels are served at `<name>.<tunnelBaseDomain>`. */
  tunnelBaseDomain: string;
  /** Host clients open their WebSocket on, normally `connect.<tunnelBaseDomain>`. */
  connectHost: string;
  /** Scheme used when reporting public URLs (`https` behind the proxy, `http` in local dev). */
  publicScheme: 'http' | 'https';
  /** Optional `:port` suffix for public URLs in local dev. */
  publicPortSuffix: string;
  /** Public key that verifies control-plane tickets. */
  ticketPublicKey: KeyObject;
  /** Bearer token for the private management API. */
  mgmtToken: string;
  /** Marketing site, linked from error pages. */
  siteUrl: string;

  // ── Internal fair-use and resource-protection controls (not plan limits) ──
  maxStreamsPerTunnel: number;
  /**
   * Whole-relay cap on requests in flight. Each stream can buffer up to one flow-control window
   * (256 KB) per direction, so this bounds worst-case memory: 2,000 streams is about 1 GB, inside
   * the container's 2 GB limit. Raise the two together.
   */
  maxStreamsTotal: number;
  /** Requests per minute a single tunnel may receive. */
  maxRequestsPerMinute: number;
  maxRequestBodyBytes: number;
  /** How long the relay waits for response headers from the client. */
  headTimeoutMs: number;
  /** How long a stream may sit with no bytes in either direction. */
  idleTimeoutMs: number;
  /** Open WebSockets per tunnel. They also count as requests in flight, but live far longer. */
  maxWebSocketsPerTunnel: number;
  /** Like `idleTimeoutMs`, for an open WebSocket: many (hot reload) are legitimately quiet for long. */
  webSocketIdleTimeoutMs: number;
  /** Handshake attempts per minute from one IP. */
  maxConnectsPerMinutePerIp: number;
  ticketRefreshGraceMs: number;
  pingIntervalMs: number;
  /** Show a "you are visiting a developer tunnel" page before HTML navigations. */
  interstitial: boolean;
  /** Trust `X-Forwarded-For` from the reverse proxy in front of the relay. */
  trustProxy: boolean;
}

function required(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key]?.trim();
  if (!value) throw new Error(`${key} is required`);
  return value;
}

function int(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env[key]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${key} must be a positive integer`);
  return value;
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): RelayConfig {
  const tunnelBaseDomain = required(env, 'TUNNEL_BASE_DOMAIN').toLowerCase();
  const mgmtToken = required(env, 'RELAY_MGMT_TOKEN');
  if (mgmtToken.length < 32) throw new Error('RELAY_MGMT_TOKEN must be at least 32 characters');
  const publicScheme = (env.PUBLIC_SCHEME?.trim() || 'https') as 'http' | 'https';
  if (publicScheme !== 'http' && publicScheme !== 'https') throw new Error('PUBLIC_SCHEME must be http or https');
  return {
    tunnelBaseDomain,
    connectHost: (env.CONNECT_HOST?.trim() || `connect.${tunnelBaseDomain}`).toLowerCase(),
    publicScheme,
    publicPortSuffix: env.PUBLIC_PORT_SUFFIX?.trim() || '',
    ticketPublicKey: loadTicketPublicKey(required(env, 'TICKET_PUBLIC_KEY')),
    mgmtToken,
    siteUrl: env.APP_ORIGIN?.trim() || `https://${tunnelBaseDomain}`,
    maxStreamsPerTunnel: int(env, 'RELAY_MAX_STREAMS_PER_TUNNEL', 300),
    maxStreamsTotal: int(env, 'RELAY_MAX_STREAMS_TOTAL', 2000),
    maxRequestsPerMinute: int(env, 'RELAY_MAX_REQUESTS_PER_MINUTE', 3000),
    maxRequestBodyBytes: int(env, 'RELAY_MAX_REQUEST_BODY_BYTES', 100 * 1024 * 1024),
    headTimeoutMs: int(env, 'RELAY_HEAD_TIMEOUT_MS', 30_000),
    idleTimeoutMs: int(env, 'RELAY_IDLE_TIMEOUT_MS', 5 * 60_000),
    maxWebSocketsPerTunnel: int(env, 'RELAY_MAX_WEBSOCKETS_PER_TUNNEL', 100),
    webSocketIdleTimeoutMs: int(env, 'RELAY_WEBSOCKET_IDLE_TIMEOUT_MS', 60 * 60_000),
    maxConnectsPerMinutePerIp: int(env, 'RELAY_MAX_CONNECTS_PER_MINUTE_PER_IP', 60),
    ticketRefreshGraceMs: int(env, 'RELAY_TICKET_REFRESH_GRACE_MS', TICKET_REFRESH_GRACE_MS),
    pingIntervalMs: int(env, 'RELAY_PING_INTERVAL_MS', 20_000),
    interstitial: env.RELAY_INTERSTITIAL?.trim() === 'on',
    trustProxy: env.RELAY_TRUST_PROXY?.trim() !== 'off',
  };
}
