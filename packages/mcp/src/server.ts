#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadStoredToken } from '@exposeport/cli';
import { z } from 'zod';
import { TunnelManager } from './tools.js';

// Token: EXPOSEPORT_TOKEN, else the one saved by `exposeport login`. Resolved per call inside the SDK
// when absent, so a missing token is reported to the agent as a tool error with a clear message.
const manager = new TunnelManager({
  connectOptions: { token: loadStoredToken(), apiUrl: process.env.EXPOSEPORT_API_URL },
});

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
const server = new McpServer({ name: 'exposeport', version });

server.registerTool(
  'start_tunnel',
  {
    title: 'Start tunnel',
    description:
      'Expose a local HTTP port on a public HTTPS URL (https://<name>.exposeport.com). Use it when an external ' +
      'service must reach a server running on this machine, for example to receive a webhook during a test. ' +
      'Returns the public URL. Starting a name that is already running here replaces it.',
    inputSchema: {
      port: z.number().int().min(1).max(65535).describe('Local port the HTTP server listens on'),
      name: z.string().min(3).max(40).regex(/^[a-z0-9-]+$/).optional()
        .describe('Stable tunnel name (lowercase letters, digits, hyphens). Omit for a temporary random name.'),
      host: z.string().optional().describe('Local host to forward to. Default 127.0.0.1.'),
      hostHeader: z.string().optional().describe(
        'Rewrite the HTTP Host header sent to the local service. Use "rewrite" for <host>:<port> or an explicit value like app.local:8080.',
      ),
    },
  },
  (args) => manager.start(args),
);

server.registerTool(
  'list_tunnels',
  {
    title: 'List tunnels',
    description:
      'List tunnels started by this server with their public URL, state, and the most recent requests each ' +
      'one received (method, path, status). Use it to check whether an expected webhook arrived.',
    inputSchema: {},
  },
  () => manager.list(),
);

server.registerTool(
  'stop_tunnel',
  {
    title: 'Stop tunnel',
    description: 'Stop a tunnel started by this server. Its public URL goes offline immediately.',
    inputSchema: { name: z.string().describe('Tunnel name as returned by start_tunnel') },
  },
  (args) => manager.stop(args),
);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void manager.closeAll().then(() => process.exit(0)));
}

await server.connect(new StdioServerTransport());
