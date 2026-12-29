#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import {
  addDomain,
  DEFAULT_API_URL,
  listDomains,
  listTunnels,
  removeDomain,
  reserveName,
  verifyDomain,
  type CustomDomain,
  pollDeviceLogin,
  releaseTunnel,
  revokeCurrentToken,
  startDeviceLogin,
  whoami,
} from './api.js';
import { connect, resolveHostHeader } from './client.js';
import { ExposePortError } from './errors.js';
import { Inspector } from './inspector.js';
import { clearStore, configPath, readStore, writeStore } from './store.js';

const HELP = `ExposePort - expose a local HTTP service on a public HTTPS URL

Usage
  exposeport login [--token <xp_...>]     Sign this machine in (opens the browser)
  exposeport http <port> [--name <name>]  Start a tunnel to http://127.0.0.1:<port>
                         [--host <host>]  Forward to another local host
                         [--host-header <value>]  Rewrite Host header ("rewrite" uses <host>:<port>)
                         [--inspect]      Show requests in a local web page and replay them
                         [--inspect-port <port>]  Port for that page (default 4040)
  exposeport status                       List your tunnels
  exposeport reserve <name>               Keep a name without starting a tunnel
  exposeport release <name>               Give up a reserved tunnel name
  exposeport domains                      List your custom domains
  exposeport domains add <domain> <name>  Point your own domain at a reserved name
  exposeport domains verify <domain>      Check the DNS records and switch it on
  exposeport domains remove <domain>      Stop serving a custom domain
  exposeport logout                       Revoke this machine's token and forget it
  exposeport whoami                       Show the signed-in account

Options
  --api <url>    Control-plane URL (default ${DEFAULT_API_URL}, or EXPOSEPORT_API_URL)
  --version, --help

Environment
  EXPOSEPORT_TOKEN   API token, overrides the one saved by "login" (useful in CI and for agents)

Free developer tunnels by Fasthotspot - https://exposeport.com
`;

interface Args {
  positional: string[];
  flags: Map<string, string | true>;
}

function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();
  const valued = new Set(['name', 'host', 'host-header', 'token', 'api', 'inspect-port']);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const [key, inline] = arg.slice(2).split('=', 2) as [string, string | undefined];
    if (inline !== undefined) flags.set(key, inline);
    else if (valued.has(key)) {
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) throw new ExposePortError('bad_request', `--${key} needs a value`);
      flags.set(key, value);
    } else flags.set(key, true);
  }
  return { positional, flags };
}

const out = (line = ''): void => void process.stdout.write(`${line}\n`);
const err = (line: string): void => void process.stderr.write(`${line}\n`);
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Set when bundled into the standalone binary, which has no package.json next to it. */
declare const __EXPOSEPORT_VERSION__: string | undefined;

function version(): string {
  if (typeof __EXPOSEPORT_VERSION__ === 'string') return __EXPOSEPORT_VERSION__;
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
    return pkg.version;
  } catch {
    return 'unknown';
  }
}

function openBrowser(url: string): void {
  const [command, args] =
    process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : ['xdg-open', [url]];
  try {
    const child = spawn(command as string, args as string[], { stdio: 'ignore', detached: true });
    child.on('error', () => {}); // No browser available (SSH, container): the printed URL is enough.
    child.unref();
  } catch {
    // Same as above.
  }
}

function requireToken(): string {
  const token = process.env.EXPOSEPORT_TOKEN || readStore().token;
  if (!token) throw new ExposePortError('unauthorized', 'Not signed in. Run `exposeport login` first.');
  return token;
}

async function login(apiUrl: string, flags: Args['flags']): Promise<void> {
  const pasted = flags.get('token');
  if (typeof pasted === 'string') {
    const me = await whoami(apiUrl, pasted);
    writeStore({ token: pasted, apiUrl });
    out(`Signed in as ${me.email}. Token saved to ${configPath()}`);
    return;
  }
  const start = await startDeviceLogin(apiUrl, hostname().slice(0, 60));
  out('To sign this machine in, open:');
  out(`  ${start.verificationUrl}`);
  out(`and confirm the code  ${start.userCode}`);
  out();
  openBrowser(start.verificationUrl);
  const deadline = Date.now() + start.expiresIn * 1000;
  while (Date.now() < deadline) {
    await sleep(Math.max(1, start.interval) * 1000);
    const result = await pollDeviceLogin(apiUrl, start.deviceCode);
    if (result.status === 'approved') {
      writeStore({ token: result.token, apiUrl });
      const me = await whoami(apiUrl, result.token);
      out(`Signed in as ${me.email}. Token saved to ${configPath()}`);
      return;
    }
  }
  throw new ExposePortError('login_expired', 'The sign-in code expired before it was approved. Run `exposeport login` again.');
}

const INSPECTOR_PORT = 4040;

/** Starts the inspector page. Without an explicit port, moves on when another tunnel's page has it. */
async function startInspector(flag: string | true | undefined): Promise<Inspector> {
  const inspector = new Inspector();
  const explicit = flag === undefined ? null : Number(flag);
  if (explicit !== null && (!Number.isInteger(explicit) || explicit < 1 || explicit > 65535)) {
    throw new ExposePortError('bad_request', '--inspect-port must be a port number');
  }
  const first = explicit ?? INSPECTOR_PORT;
  const last = explicit ?? INSPECTOR_PORT + 9;
  for (let port = first; ; port++) {
    try {
      await inspector.listen(port);
      return inspector;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
      if (port >= last) {
        throw new ExposePortError('port_in_use', `Port ${port} is already in use. Pick another with --inspect-port.`);
      }
    }
  }
}

async function http(apiUrl: string, args: Args): Promise<void> {
  const port = Number(args.positional[1]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ExposePortError('bad_request', 'Usage: exposeport http <port> [--name <name>]');
  }
  const name = args.flags.get('name');
  const host = args.flags.get('host');
  const localHost = typeof host === 'string' ? host : '127.0.0.1';
  const hostHeaderFlag = args.flags.get('host-header');
  const hostHeader = typeof hostHeaderFlag === 'string' ? hostHeaderFlag : undefined;
  const resolvedHostHeader = resolveHostHeader(hostHeader, localHost, port);
  const token = requireToken();
  const inspect = args.flags.has('inspect') || args.flags.has('inspect-port');
  const inspector = inspect ? await startInspector(args.flags.get('inspect-port')) : undefined;
  const tunnel = await connect({
    inspector,
    port,
    host: localHost,
    hostHeader,
    name: typeof name === 'string' ? name : undefined,
    token,
    apiUrl,
  });
  out(`Tunnel online   ${tunnel.url}  ->  http://${localHost}:${port}`);
  if (resolvedHostHeader) out(`Host header     ${resolvedHostHeader}`);
  if (inspector) out(`Inspector       ${inspector.url}`);
  out('Press Ctrl+C to stop. The name stays reserved to your account.');
  out();

  tunnel.on('request', (event) => {
    out(`${new Date().toTimeString().slice(0, 8)}  ${String(event.status).padEnd(3)}  ${event.method.padEnd(6)} ${event.path}  ${event.durationMs}ms`);
  });
  tunnel.on('disconnect', (reason) => err(`Connection lost (${reason}). Reconnecting...`));
  tunnel.on('reconnect', () => err(`Back online at ${tunnel.url}`));

  await new Promise<void>((resolve, reject) => {
    tunnel.on('close', (error) => (error ? reject(error) : resolve()));
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.once(signal, () => void tunnel.close());
    }
  });
  await inspector?.close();
  out('Tunnel stopped.');
}

function printDomain(domain: CustomDomain): void {
  const state = domain.status === 'active' ? 'active' : domain.status === 'failed' ? 'stopped' : 'waiting for DNS';
  out(`${domain.hostname}  ->  ${domain.tunnelName}  (${state})`);
  if (domain.status !== 'active') {
    for (const record of domain.records) out(`  ${record.type.padEnd(5)} ${record.name}  ${record.value}`);
    if (domain.lastError) out(`  ${domain.lastError}`);
  }
}

async function domains(apiUrl: string, token: string, positional: string[]): Promise<void> {
  const [sub, hostname, tunnel] = positional;
  const find = async (): Promise<CustomDomain> => {
    if (!hostname) throw new ExposePortError('bad_request', `Usage: exposeport domains ${sub} <domain>`);
    const found = (await listDomains(apiUrl, token)).domains.find((d) => d.hostname === hostname.toLowerCase());
    if (!found) throw new ExposePortError('not_found', `You have no custom domain ${hostname}.`);
    return found;
  };
  switch (sub) {
    case undefined: {
      const list = await listDomains(apiUrl, token);
      if (list.domains.length === 0) return out('No custom domains. Add one with `exposeport domains add <domain> <name>`.');
      list.domains.forEach(printDomain);
      return;
    }
    case 'add': {
      if (!hostname || !tunnel) throw new ExposePortError('bad_request', 'Usage: exposeport domains add <domain> <reserved name>');
      const { domain } = await addDomain(apiUrl, token, hostname, tunnel);
      out('Create these DNS records, then run `exposeport domains verify ' + domain.hostname + '`:');
      return printDomain(domain);
    }
    case 'verify': {
      const { domain } = await verifyDomain(apiUrl, token, (await find()).id);
      printDomain(domain);
      if (domain.status !== 'active') process.exitCode = 1;
      return;
    }
    case 'remove': {
      const domain = await find();
      await removeDomain(apiUrl, token, domain.id);
      return out(`Removed ${domain.hostname}.`);
    }
    default:
      throw new ExposePortError('bad_request', 'Usage: exposeport domains [add <domain> <name> | verify <domain> | remove <domain>]');
  }
}

async function status(apiUrl: string): Promise<void> {
  const { tunnels, maxOnline, relayReachable } = await listTunnels(apiUrl, requireToken());
  if (relayReachable) {
    out(`${tunnels.filter((t) => t.online).length} of ${maxOnline} tunnels online`);
  } else {
    // Do not print "offline" for something we could not check.
    out('The relay is not answering right now, so online status is unknown.');
  }
  if (tunnels.length === 0) {
    out('No tunnels yet. Start one with: exposeport http 3000');
    return;
  }
  for (const tunnel of tunnels) {
    const state = tunnel.online === null ? 'unknown' : tunnel.online ? 'online ' : 'offline';
    out(`  ${state}  ${tunnel.url}${tunnel.ephemeral ? '  (temporary name)' : ''}`);
  }
}

const HINTS: Record<string, string> = {
  unauthorized: 'Run `exposeport login`, or check EXPOSEPORT_TOKEN.',
  tunnel_released: 'Your token still works. Start the tunnel again to claim the name back, if nobody else has taken it.',
  tunnel_closed: 'You can start it again. Write to abuse@exposeport.com if this keeps happening.',
  account_suspended: 'Write to abuse@exposeport.com if you think this is a mistake.',
  name_taken: 'That name belongs to another account. Pick a different --name.',
  tunnel_limit: 'Stop a running tunnel (see `exposeport status`) and try again.',
  name_limit: 'Free a name with `exposeport release <name>`.',
  token_limit: 'Revoke a token you no longer use in the dashboard, then run `exposeport login` again.',
  network_error: 'Check your internet connection.',
};

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const command = args.positional[0];
  if (args.flags.has('version')) return out(version());
  if (!command || command === 'help' || args.flags.has('help')) return out(HELP);

  const apiFlag = args.flags.get('api');
  const apiUrl = (typeof apiFlag === 'string' ? apiFlag : undefined) ?? process.env.EXPOSEPORT_API_URL ?? readStore().apiUrl ?? DEFAULT_API_URL;

  switch (command) {
    case 'login':
      return login(apiUrl, args.flags);
    case 'http':
      return http(apiUrl, args);
    case 'status':
      return status(apiUrl);
    case 'whoami': {
      const me = await whoami(apiUrl, requireToken());
      return out(me.email);
    }
    case 'reserve': {
      const name = args.positional[1];
      if (!name) throw new ExposePortError('bad_request', 'Usage: exposeport reserve <name>');
      const reserved = await reserveName(apiUrl, requireToken(), name);
      return out(`Reserved ${reserved.url}\nIt stays yours until you run \`exposeport release ${reserved.name}\`.`);
    }
    case 'domains':
      return domains(apiUrl, requireToken(), args.positional.slice(1));
    case 'release': {
      const name = args.positional[1];
      if (!name) throw new ExposePortError('bad_request', 'Usage: exposeport release <name>');
      await releaseTunnel(apiUrl, requireToken(), name);
      return out(`Released ${name}.`);
    }
    case 'logout': {
      const token = readStore().token;
      if (token) {
        try {
          await revokeCurrentToken(apiUrl, token);
        } catch (error) {
          // Still forget it locally, but say that the server-side revoke did not happen.
          err(`Could not revoke the token on the server (${(error as Error).message}). Revoke it from the dashboard.`);
        }
      }
      clearStore();
      return out('Signed out on this machine.');
    }
    default:
      throw new ExposePortError('bad_request', `Unknown command "${command}". Run \`exposeport help\`.`);
  }
}

main().catch((error: unknown) => {
  if (error instanceof ExposePortError) {
    err(`Error: ${error.message}  [${error.code}]`);
    const hint = HINTS[error.code];
    if (hint) err(hint);
  } else {
    err(`Unexpected error: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  }
  process.exit(1);
});
