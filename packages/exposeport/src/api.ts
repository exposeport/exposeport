import { ExposePortError } from './errors.js';

export const DEFAULT_API_URL = 'https://exposeport.com';

export interface TicketGrant {
  /** Short-lived signed ticket presented to the relay. */
  ticket: string;
  /** WebSocket URL of the relay's connect endpoint. */
  connectUrl: string;
  /** Public URL the tunnel is served at. */
  publicUrl: string;
  /** Tunnel name (the generated one when none was requested). */
  name: string;
}

/** Returns a ticket for `name`, or for a new random name when `name` is undefined. */
export type TicketProvider = (name: string | undefined) => Promise<TicketGrant>;

export interface TunnelSummary {
  name: string;
  url: string;
  /** null when the relay could not be asked: unknown, not offline. */
  online: boolean | null;
  ephemeral: boolean;
  lastOnlineAt: string | null;
}

async function call<T>(apiUrl: string, path: string, init: { method: string; token?: string; body?: unknown }): Promise<T> {
  let response: Response;
  try {
    response = await fetch(new URL(path, apiUrl), {
      method: init.method,
      headers: {
        accept: 'application/json',
        ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
  } catch (cause) {
    throw new ExposePortError('network_error', `Could not reach ExposePort at ${apiUrl}: ${(cause as Error).message}`);
  }
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    // Non-JSON body: handled below as an unexpected response.
  }
  if (!response.ok) {
    const body = payload as { error?: string; message?: string } | null;
    throw new ExposePortError(
      body?.error ?? 'unexpected_response',
      body?.message ?? `ExposePort answered HTTP ${response.status}`,
      response.status,
    );
  }
  if (payload === null) throw new ExposePortError('unexpected_response', 'ExposePort returned an unreadable response');
  return payload as T;
}

export const apiTicketProvider = (apiUrl: string, token: string): TicketProvider =>
  (name) => call<TicketGrant>(apiUrl, '/api/v1/tunnels/connect', { method: 'POST', token, body: name ? { name } : {} });

export const listTunnels = (apiUrl: string, token: string): Promise<{ tunnels: TunnelSummary[]; maxOnline: number; relayReachable: boolean }> =>
  call(apiUrl, '/api/v1/tunnels', { method: 'GET', token });

export const releaseTunnel = (apiUrl: string, token: string, name: string): Promise<{ released: boolean }> =>
  call(apiUrl, `/api/v1/tunnels/${encodeURIComponent(name)}`, { method: 'DELETE', token });

/** Reserves a tunnel name without starting a tunnel. It stays with the account until released. */
export const reserveName = (apiUrl: string, token: string, name: string): Promise<{ name: string; url: string }> =>
  call(apiUrl, '/api/v1/tunnels', { method: 'POST', token, body: { name } });

export interface CustomDomain {
  id: string;
  hostname: string;
  tunnelName: string;
  status: 'pending' | 'active' | 'failed';
  records: { type: 'CNAME' | 'TXT'; name: string; value: string }[];
  lastCheckAt: string | null;
  lastError: string | null;
}

export const listDomains = (apiUrl: string, token: string): Promise<{ domains: CustomDomain[]; maxDomains: number }> =>
  call(apiUrl, '/api/v1/domains', { method: 'GET', token });

/** Starts attaching a custom domain to a reserved name. Publish the returned DNS records, then verify. */
export const addDomain = (apiUrl: string, token: string, hostname: string, tunnel: string): Promise<{ domain: CustomDomain }> =>
  call(apiUrl, '/api/v1/domains', { method: 'POST', token, body: { hostname, tunnel } });

export const verifyDomain = (apiUrl: string, token: string, id: string): Promise<{ domain: CustomDomain }> =>
  call(apiUrl, `/api/v1/domains/${encodeURIComponent(id)}/verify`, { method: 'POST', token, body: {} });

export const removeDomain = (apiUrl: string, token: string, id: string): Promise<{ removed: boolean }> =>
  call(apiUrl, `/api/v1/domains/${encodeURIComponent(id)}`, { method: 'DELETE', token });

export interface DeviceStart {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  /** Seconds between polls. */
  interval: number;
  /** Seconds until the codes expire. */
  expiresIn: number;
}

export const startDeviceLogin = (apiUrl: string, label: string): Promise<DeviceStart> =>
  call(apiUrl, '/api/v1/cli/device', { method: 'POST', body: { label } });

/** Resolves with a token once approved; `status: 'pending'` means keep polling. */
export const pollDeviceLogin = (apiUrl: string, deviceCode: string): Promise<{ status: 'pending' } | { status: 'approved'; token: string }> =>
  call(apiUrl, '/api/v1/cli/device/token', { method: 'POST', body: { deviceCode } });

export const whoami = (apiUrl: string, token: string): Promise<{ email: string; name: string | null }> =>
  call(apiUrl, '/api/v1/me', { method: 'GET', token });

export const revokeCurrentToken = (apiUrl: string, token: string): Promise<{ revoked: boolean }> =>
  call(apiUrl, '/api/v1/cli/logout', { method: 'POST', token });
