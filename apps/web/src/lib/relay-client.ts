import { env } from '@/env';

export interface RelaySession {
  sessionId: string;
  name: string;
  userId: string;
  tunnelId: string;
  tokenId: string;
  hosts?: string[];
  connectedAt: number;
  lastRefreshAt: number;
  activeStreams: number;
  requests: number;
  bytesIn: number;
  bytesOut: number;
}

export interface RelayUsage {
  userId: string;
  requests: number;
  bytesIn: number;
  bytesOut: number;
}

export class RelayUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RelayUnavailableError';
  }
}

async function relay<T>(path: string, init: { method?: 'GET' | 'POST'; body?: unknown } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${env.relayMgmtUrl}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        authorization: `Bearer ${env.relayMgmtToken}`,
        ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
  } catch (cause) {
    throw new RelayUnavailableError(`relay management API unreachable: ${(cause as Error).message}`);
  }
  if (!response.ok) throw new RelayUnavailableError(`relay management API answered HTTP ${response.status}`);
  return (await response.json()) as T;
}

export const listRelaySessions = async (userId?: string): Promise<RelaySession[]> =>
  (await relay<{ sessions: RelaySession[] }>(`/internal/sessions${userId ? `?userId=${encodeURIComponent(userId)}` : ''}`)).sessions;

export const drainRelayUsage = async (): Promise<RelayUsage[]> =>
  (await relay<{ users: RelayUsage[] }>('/internal/usage/drain', { method: 'POST' })).users;

/**
 * Closes live tunnels for a user, tunnel or API token. Returns `null` when the relay could not be
 * reached: the caller must tell the user, because the session then only ends when its ticket refresh
 * fails (within the relay's grace window) rather than immediately.
 */
export async function killRelaySessions(
  target: { userId?: string; tunnelId?: string; tokenId?: string },
  reason: 'revoked' | 'released' | 'suspended' | 'deleted' | 'disconnected',
): Promise<number | null> {
  try {
    return (await relay<{ killed: number }>('/internal/kill', { method: 'POST', body: { ...target, reason } })).killed;
  } catch (error) {
    if (error instanceof RelayUnavailableError) return null;
    throw error;
  }
}

/**
 * Tells the relay which custom domains a live tunnel serves, effective at once. Returns `null` when the
 * relay could not be reached: the change then applies at the tunnel's next ticket refresh (10 minutes).
 */
export async function setRelayHosts(tunnelId: string, hosts: string[]): Promise<number | null> {
  try {
    return (await relay<{ updated: number }>('/internal/hosts', { method: 'POST', body: { tunnelId, hosts } })).updated;
  } catch (error) {
    if (error instanceof RelayUnavailableError) return null;
    throw error;
  }
}

export const relayHealth = async (): Promise<Record<string, unknown> | null> => {
  try {
    return await relay<Record<string, unknown>>('/internal/health');
  } catch (error) {
    if (error instanceof RelayUnavailableError) return null;
    throw error;
  }
};
