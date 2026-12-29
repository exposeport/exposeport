export type DocOption = {
  name: string;
  type: string;
  description: string;
};

export type DocSection = {
  slug: string;
  title: string;
  description: string;
  intro: string;
  keywords: string[];
  steps?: { title: string; body: string; code?: string }[];
  bullets?: { title: string; body: string }[];
  options?: DocOption[];
  codeExamples?: { title: string; code: string; note?: string }[];
};

export const DOCS: DocSection[] = [
  {
    slug: 'getting-started',
    title: 'Getting started with ExposePort',
    description:
      'Install the ExposePort CLI, sign in, and expose a local HTTP server on a public HTTPS URL in minutes.',
    intro:
      'ExposePort creates a secure public HTTPS URL for a local web server running on your machine. It is built for localhost webhook testing, sharing work in progress, and giving AI agents a reachable callback URL without deploying.',
    keywords: ['ExposePort getting started', 'expose localhost', 'localhost to HTTPS URL', 'developer tunnel setup'],
    steps: [
      {
        title: 'Install the CLI',
        body: 'Install the ExposePort CLI globally with npm. Node.js 22 or newer is required.',
        code: 'npm install -g @exposeport/cli',
      },
      {
        title: 'Sign in',
        body: 'Sign in once to connect the CLI to your ExposePort account. The login command prints a browser link and code to approve.',
        code: 'exposeport login',
      },
      {
        title: 'Start a tunnel',
        body: 'Run the HTTP tunnel command with the local port your app listens on. Use --name to keep a stable public URL for webhooks.',
        code: 'exposeport http 3000 --name my-app\n# -> https://my-app.exposeport.com',
      },
      {
        title: 'Use the public URL',
        body: 'Send the HTTPS URL to a webhook provider, browser, or teammate. ExposePort forwards HTTP and WebSocket traffic to your local server.',
      },
    ],
    bullets: [
      { title: 'No config file', body: 'Expose a local port with one command. ExposePort does not require a tunnel config file to get started.' },
      { title: 'Stable names', body: 'Reserved tunnel names stay yours between sessions, so webhook URLs do not change every time you reconnect.' },
      { title: 'Works with existing apps', body: 'Use ExposePort with any local HTTP server: Next.js, Express, Django, Rails, Laravel, Go, or anything listening on a port.' },
    ],
  },
  {
    slug: 'cli',
    title: 'ExposePort CLI reference',
    description:
      'Learn ExposePort CLI commands for login, creating HTTP tunnels, rewriting the Host header, reserving names, checking status, and managing custom domains.',
    intro:
      'The ExposePort CLI is the fastest way to create a localhost tunnel from a terminal. It can sign in, start tunnels, rewrite the HTTP Host header for local servers that check it, reserve names, inspect account status, and manage custom domains.',
    keywords: ['ExposePort CLI', 'tunnel CLI', 'exposeport http command', 'localhost tunnel command', 'host header rewrite'],
    bullets: [
      { title: 'exposeport login', body: 'Signs in and saves an API token locally. Use --token xp_... for non-interactive environments.' },
      { title: 'exposeport http <port>', body: 'Creates a public HTTPS tunnel to a local port. Add --name for a stable address and --inspect for a local request inspector.' },
      { title: '--host <host>', body: 'Forwards to another local host instead of the default 127.0.0.1.' },
      { title: '--host-header <value>', body: 'Rewrites the HTTP Host header sent to your local server. Use "rewrite" to set it to <host>:<port>, or pass an explicit value such as app.local:8080. Useful when a local app or virtual host validates the Host header. X-Forwarded-Host is preserved.' },
      { title: 'exposeport status', body: 'Shows account tunnels and whether they are online, offline, or unknown.' },
      { title: 'exposeport reserve <name>', body: 'Reserves a tunnel name so the URL stays yours even when no tunnel is running.' },
      { title: 'exposeport release <name>', body: 'Releases a reserved name you no longer need.' },
      { title: 'exposeport domains', body: 'Lists, adds, verifies, and removes custom domains attached to reserved tunnel names.' },
    ],
    codeExamples: [{
      title: 'Common CLI commands',
      code: `exposeport login
exposeport http 3000 --name my-app
exposeport http 8080 --host 127.0.0.1 --inspect
exposeport http 3000 --host-header rewrite
exposeport http 3000 --host-header app.local:8080
exposeport status
exposeport reserve my-app
exposeport domains add api.example.com my-app
exposeport domains verify api.example.com`,
      note: 'Use npx -y @exposeport/cli <command> if you do not want a global install.',
    }],
  },
  {
    slug: 'webhooks',
    title: 'Test webhooks on localhost',
    description:
      'Use ExposePort to receive Stripe, GitHub, Slack, and other webhooks on localhost with a stable public HTTPS URL.',
    intro:
      'Webhook providers need a public HTTPS endpoint. ExposePort gives your local webhook handler a real public URL so you can test webhook deliveries against the code running on your machine.',
    keywords: ['webhook testing', 'localhost webhook URL', 'Stripe webhook localhost', 'GitHub webhook tunnel'],
    steps: [
      {
        title: 'Start your local webhook handler',
        body: 'Run your app locally and confirm the webhook route responds on the expected port, for example http://127.0.0.1:3000/webhooks/stripe.',
        code: 'curl -i http://127.0.0.1:3000/webhooks/stripe',
      },
      {
        title: 'Create a stable tunnel',
        body: 'Start ExposePort with a reserved name so your webhook URL stays the same across development sessions.',
        code: 'exposeport http 3000 --name my-webhooks',
      },
      {
        title: 'Configure the provider',
        body: 'Copy the full HTTPS endpoint into the webhook provider settings. Include the exact path your app expects.',
        code: 'https://my-webhooks.exposeport.com/webhooks/stripe',
      },
      {
        title: 'Inspect and debug',
        body: 'Trigger a test event from the provider. Use --inspect to view request headers and bodies locally and replay requests while debugging.',
        code: 'exposeport http 3000 --name my-webhooks --inspect\n# Inspector: http://127.0.0.1:4040',
      },
    ],
    bullets: [
      { title: 'Stable webhook URLs', body: 'A named ExposePort tunnel keeps the same address, so you do not need to update provider settings after every reconnect.' },
      { title: 'HTTP and WebSocket support', body: 'ExposePort forwards normal HTTP requests and WebSocket connections to your local service.' },
      { title: 'Local request inspector', body: 'The optional inspector runs on 127.0.0.1 and keeps captures in local memory for debugging and replay.' },
      { title: 'Host header rewriting', body: 'If your local framework checks the HTTP Host header, start the tunnel with --host-header rewrite (or a fixed value) so local virtual hosts accept forwarded webhook requests.' },
    ],
  },
  {
    slug: 'ai-agents-and-mcp',
    title: 'Use ExposePort with AI agents and MCP',
    description:
      'Connect ExposePort to AI coding agents with the MCP server or agent skill. Start tunnels, inspect requests, and run webhook tests from agent workflows.',
    intro:
      'ExposePort is built for AI agent workflows. The MCP server gives agents tools to start, list, and stop tunnels. The agent skill teaches agents how to use ExposePort safely for localhost and webhook testing.',
    keywords: ['ExposePort MCP', 'MCP tunnel server', 'AI agent webhook testing', 'ExposePort agent skill'],
    options: [
      { name: 'port', type: 'number (required)', description: 'Local port the HTTP server listens on (1–65535).' },
      { name: 'name', type: 'string', description: 'Stable tunnel name. Omit for a temporary random name.' },
      { name: 'host', type: 'string', description: 'Local host to forward to. Default "127.0.0.1".' },
      { name: 'hostHeader', type: 'string', description: 'Rewrite the HTTP Host header sent to the local service. Use "rewrite" for <host>:<port> or an explicit value such as "app.local:8080".' },
    ],
    codeExamples: [
      {
        title: 'start_tunnel input',
        code: '{ "port": 3000, "name": "my-app", "hostHeader": "rewrite" }',
        note: 'list_tunnels takes no arguments; stop_tunnel takes { "name": "<name>" }.',
      },
      {
        title: 'MCP client config',
        code: `{
  "mcpServers": {
    "exposeport": {
      "command": "npx",
      "args": ["-y", "@exposeport/mcp"]
    }
  }
}`,
        note: 'Run npx -y @exposeport/cli login first, or add EXPOSEPORT_TOKEN in the MCP client environment.',
      },
    ],
    bullets: [
      { title: 'MCP tools', body: 'The @exposeport/mcp server exposes start_tunnel, list_tunnels, and stop_tunnel tools over stdio.' },
      { title: 'Agent skill', body: 'The @exposeport/skill package teaches agents the CLI, MCP tools, auth flow, and common error codes.' },
      { title: 'Webhook debugging flow', body: 'An agent can start a tunnel, pass the public URL to a service, inspect recent request status, and stop the tunnel when done.' },
      { title: 'Secure local auth', body: 'Sign in once with the CLI to save a token locally, or provide EXPOSEPORT_TOKEN through MCP client environment settings.' },
    ],
  },
  {
    slug: 'custom-domains',
    title: 'Use custom domains with ExposePort',
    description:
      'Attach your own domain to an ExposePort tunnel. Reserve a name, add DNS records, verify ownership, and serve your local app on a custom HTTPS domain.',
    intro:
      'ExposePort supports custom domains for reserved tunnel names. This is useful when you need a branded callback URL or want to keep a stable domain you control.',
    keywords: ['custom domain tunnel', 'ExposePort custom domain', 'HTTPS tunnel custom domain', 'branded webhook URL'],
    steps: [
      {
        title: 'Reserve a tunnel name',
        body: 'Custom domains attach to reserved tunnel names. Reserve a name first.',
        code: 'exposeport reserve my-app',
      },
      {
        title: 'Add the domain',
        body: 'Add your domain and point it at the reserved name. ExposePort returns the DNS records to create.',
        code: 'exposeport domains add api.example.com my-app',
      },
      {
        title: 'Verify DNS',
        body: 'After DNS propagates, verify the domain. If you use Cloudflare, keep the record DNS-only until verification is active.',
        code: 'exposeport domains verify api.example.com',
      },
      {
        title: 'Start the tunnel',
        body: 'Run the tunnel with the reserved name. The custom domain will route to the same local service once active.',
        code: 'exposeport http 3000 --name my-app',
      },
    ],
  },
  {
    slug: 'sdk',
    title: 'ExposePort JavaScript SDK',
    description:
      'Use the ExposePort TypeScript/JavaScript SDK to create tunnels programmatically, listen for requests, and close tunnels from code.',
    intro:
      'The ExposePort JavaScript SDK uses the same client as the CLI. It lets you open tunnels from Node.js code, rewrite the Host header for local virtual hosts, observe request events, and handle errors with stable error codes.',
    keywords: ['ExposePort SDK', 'JavaScript tunnel SDK', 'TypeScript tunnel client', 'programmatic localhost tunnel', 'hostHeader option'],
    codeExamples: [{
      title: 'Create a tunnel from code',
      code: `import { connect } from '@exposeport/cli';

const tunnel = await connect({ port: 3000, name: 'my-app', hostHeader: 'rewrite' });
console.log(tunnel.url); // https://my-app.exposeport.com

tunnel.on('request', (r) => console.log(r.method, r.path, r.status));
tunnel.on('close', (error) => error && console.error(error.code, error.message));

await tunnel.close();`,
      note: 'Set EXPOSEPORT_TOKEN in the environment, or pass an API token when connecting.',
    }],
    options: [
      { name: 'port', type: 'number (required)', description: 'Local port to forward public requests to (1–65535).' },
      { name: 'host', type: 'string', description: 'Local host to forward to. Default "127.0.0.1".' },
      { name: 'hostHeader', type: 'string', description: 'Rewrite the HTTP Host header sent to the local service. Use "rewrite" for <host>:<port>, or an explicit value such as "app.local:8080". X-Forwarded-Host is preserved.' },
      { name: 'name', type: 'string', description: 'Reserved tunnel name (<name>.exposeport.com). Omit for a temporary random name.' },
      { name: 'token', type: 'string', description: 'API token (xp_...). Falls back to EXPOSEPORT_TOKEN or the token saved by exposeport login.' },
      { name: 'apiUrl', type: 'string', description: 'Control-plane URL. Falls back to EXPOSEPORT_API_URL, then https://exposeport.com.' },
      { name: 'inspector', type: 'Inspector', description: 'Capture requests and responses in memory on this machine. Off when omitted.' },
      { name: 'reconnect', type: 'boolean', description: 'Reconnect automatically after a dropped connection. Default true.' },
      { name: 'ticketProvider', type: 'TicketProvider', description: 'Advanced/testing: supply signed tickets directly instead of calling the control plane.' },
      { name: 'refreshIntervalMs', type: 'number', description: 'Advanced/testing: override the ticket refresh interval in milliseconds.' },
    ],
    bullets: [
      { title: 'Typed events', body: 'Listen for request and close events to observe tunnel activity from your application or test harness.' },
      { title: 'Host header control', body: 'Pass hostHeader: "rewrite" to send <host>:<port> to the local service, or set an explicit Host value. X-Forwarded-Host is preserved.' },
      { title: 'Stable error codes', body: 'Failures are exposed as ExposePortError values with stable codes such as unauthorized, name_taken, and tunnel_limit.' },
      { title: 'Good for tests', body: 'Use the SDK in integration tests when an external service needs a public callback URL to your local test server.' },
    ],
  },
];

export function getDoc(slug: string): DocSection | undefined {
  return DOCS.find((doc) => doc.slug === slug);
}
