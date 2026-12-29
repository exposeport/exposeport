import { connect, ExposePortError, type ConnectOptions, type Tunnel } from '@exposeport/cli';

export interface ToolResult {
  [key: string]: unknown;
  content: { type: 'text'; text: string }[];
  isError?: boolean;
}

export interface TunnelManagerOptions {
  /** Base options for every tunnel (token, apiUrl, or a ticketProvider in tests). */
  connectOptions: Omit<ConnectOptions, 'port' | 'name' | 'host' | 'hostHeader'>;
  /** Injectable for tests. */
  connectFn?: typeof connect;
}

interface Entry {
  tunnel: Tunnel;
  port: number;
  host: string;
  startedAt: number;
  requests: { method: string; path: string; status: number; at: string }[];
  closedReason: string | null;
}

const RECENT_REQUESTS = 20;

const text = (value: unknown): ToolResult => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });

/** Errors go back to the agent as tool errors with the stable code, never as a success-shaped result. */
function failure(error: unknown): ToolResult {
  const body =
    error instanceof ExposePortError
      ? { error: error.code, message: error.message }
      : { error: 'internal_error', message: error instanceof Error ? error.message : String(error) };
  return { isError: true, content: [{ type: 'text', text: JSON.stringify(body, null, 2) }] };
}

/** Holds the tunnels this MCP server process opened. They close when the process exits. */
export class TunnelManager {
  private readonly entries = new Map<string, Entry>();
  private readonly connectFn: typeof connect;

  constructor(private readonly options: TunnelManagerOptions) {
    this.connectFn = options.connectFn ?? connect;
  }

  async start(input: { port: number; name?: string; host?: string; hostHeader?: string }): Promise<ToolResult> {
    try {
      const host = input.host ?? '127.0.0.1';
      const tunnel = await this.connectFn({
        ...this.options.connectOptions,
        port: input.port,
        name: input.name,
        host,
        hostHeader: input.hostHeader,
      });
      const existing = this.entries.get(tunnel.name);
      if (existing && existing.tunnel !== tunnel) await existing.tunnel.close();
      const entry: Entry = { tunnel, port: input.port, host, startedAt: Date.now(), requests: [], closedReason: null };
      this.entries.set(tunnel.name, entry);
      tunnel.on('request', (event) => {
        entry.requests.push({ method: event.method, path: event.path, status: event.status, at: new Date().toISOString() });
        if (entry.requests.length > RECENT_REQUESTS) entry.requests.shift();
      });
      tunnel.on('close', (error) => {
        entry.closedReason = error ? `${error.code}: ${error.message}` : 'stopped';
      });
      return text({
        name: tunnel.name,
        url: tunnel.url,
        forwardsTo: `http://${host}:${input.port}`,
        note: 'Public requests to the url are forwarded to the local port until stop_tunnel is called or this server exits.',
      });
    } catch (error) {
      return failure(error);
    }
  }

  list(): ToolResult {
    return text({
      tunnels: [...this.entries.values()].map((entry) => ({
        name: entry.tunnel.name,
        url: entry.tunnel.url,
        forwardsTo: `http://${entry.host}:${entry.port}`,
        state: entry.closedReason ? `closed (${entry.closedReason})` : entry.tunnel.online ? 'online' : 'reconnecting',
        requestsSeen: entry.requests.length,
        recentRequests: entry.requests,
      })),
    });
  }

  async stop(input: { name: string }): Promise<ToolResult> {
    const entry = this.entries.get(input.name.trim().toLowerCase());
    if (!entry) {
      return failure(new ExposePortError('not_found', `No tunnel named "${input.name}" was started by this server. Use list_tunnels.`));
    }
    await entry.tunnel.close();
    this.entries.delete(entry.tunnel.name);
    return text({ stopped: entry.tunnel.name, note: 'The name stays reserved to the account and can be started again.' });
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.entries.values()].map((entry) => entry.tunnel.close()));
    this.entries.clear();
  }
}
