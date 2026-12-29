<img src="logo.svg" alt="" width="112" height="64">

# ExposePort

Expose a local HTTP service on a public HTTPS URL. Free developer tunnels for webhook testing and AI
agents, built by [Fasthotspot](https://fasthotspot.net).

```bash
npm install -g @exposeport/cli
exposeport login
exposeport http 3000 --name my-app     # -> https://my-app.exposeport.com
```

## Layout

| Path | What it is |
|---|---|
| `apps/web` | Next.js control plane: site, dashboard, Better Auth, REST API, Postgres (Drizzle) |
| `apps/relay` | Data plane: routes public requests to connected clients over WebSocket. No database |
| `packages/protocol` | Frames, tickets, name rules. [`CONTRACT.md`](packages/protocol/CONTRACT.md) is the language-neutral wire spec |
| `packages/exposeport` | npm `@exposeport/cli`: the CLI and the TypeScript SDK |
| `packages/mcp` | `@exposeport/mcp`: MCP server (`start_tunnel`, `list_tunnels`, `stop_tunnel`) |
| `packages/skill` | `@exposeport/skill`: agent skill (`skills/exposeport/SKILL.md`) teaching agents to use ExposePort |
| `docs/` | [`COMPARISON.md`](docs/COMPARISON.md), [`RELEASING.md`](docs/RELEASING.md) |

How it fits together: a client asks the web app for a short-lived signed **ticket** using its API token,
then opens a WebSocket to the relay with that ticket. The relay verifies the signature with a public key,
enforces the concurrent-tunnel limit, and forwards public requests for `<name>.exposeport.com` down the
socket. The relay never sees API tokens and has no database access; the web app reaches the relay only
through a token-protected management API on a separate, unrouted port.

## Local development

Requires Node 22+, pnpm and Docker.

```bash
pnpm install
cp .env.example .env
pnpm --filter @exposeport/web keys:generate    # paste the four values into .env
pnpm dev:db                                    # Postgres on 127.0.0.1:5446
pnpm build:libs
pnpm dev:relay                                 # public :8080, management :8081
pnpm dev:web                                   # http://localhost:3000 (applies migrations first)
```

`*.localtest.me` resolves to 127.0.0.1, so tunnels work locally without DNS setup. Sign up at
http://localhost:3000/sign-in (the verification link is printed in the web server log when
`RESEND_API_KEY` is empty), then:

```bash
export EXPOSEPORT_API_URL=http://localhost:3000
node packages/exposeport/dist/cli.js login
node packages/exposeport/dist/cli.js http 3000 --name demo
curl http://demo.localtest.me:8080/
```

WebSocket connections pass through tunnels as well. `exposeport http 3000 --inspect` adds a page on
`http://127.0.0.1:4040` that shows each request and response and can replay them. If your local app checks the
HTTP `Host` header, pass `--host-header rewrite` (sets it to `<host>:<port>`) or `--host-header app.local:8080`.

## Commands

```bash
pnpm build          # everything
pnpm test           # builds the libraries, then runs all tests (web tests need `pnpm dev:db`)
pnpm typecheck
pnpm lint           # ESLint for apps/web
pnpm release:pack   # pack the npm packages and test them outside the workspace (docs/RELEASING.md)
pnpm --filter @exposeport/web db:generate      # new migration after a schema change
pnpm --filter @exposeport/web admin grant <email>   # make an account an administrator (then open /admin)
```

## SDK

```ts
import { connect } from '@exposeport/cli';

const tunnel = await connect({ port: 3000, name: 'my-app', hostHeader: 'rewrite' });   // token from EXPOSEPORT_TOKEN
console.log(tunnel.url);
tunnel.on('request', (r) => console.log(r.method, r.path, r.status));
tunnel.on('close', (error) => error && console.error(error.code, error.message));
await tunnel.close();
```

`connect()` options include `port`, `host`, `hostHeader` (`"rewrite"` or a fixed `Host` value), `name`, `token`,
`apiUrl`, `inspector`, and `reconnect`; the full reference is at `https://exposeport.com/docs/sdk`.

Failures are `ExposePortError` with a stable `.code` (`unauthorized`, `name_taken`, `tunnel_limit`, ...).

## AI agents: MCP server and agent skill

MCP server (`@exposeport/mcp`, Node 22+). Sign in once with `npx -y @exposeport/cli login` (or set
`EXPOSEPORT_TOKEN` in `env` instead):

```json
{ "mcpServers": { "exposeport": { "command": "npx", "args": ["-y", "@exposeport/mcp"] } } }
```

Snippets for Claude Code, Codex, Cursor, VS Code and OpenCode, plus a copyable agent prompt, live on
`https://exposeport.com/dashboard` under **Use with AI agents**.

Typical agent flow for a webhook test: `start_tunnel({ port })`, give the returned URL to the external
service, trigger the event, then `list_tunnels` to see the requests that arrived, then `stop_tunnel`.
Tunnels started over MCP close when the MCP server exits, and `list_tunnels` / `stop_tunnel` only see tunnels
started by that MCP server process.

### Agent skill (`@exposeport/skill`)

Teaches agents how to use the MCP tools, the CLI, auth and error codes:

```bash
npx skills add exposeport.com                       # well-known discovery on exposeport.com
npx skills add exposeport/exposeport/packages/skill # straight from this repo
# or keep it pinned in package.json:
npm install -D @exposeport/skill && npx skills sync -y
```

## Security model, briefly

- API tokens are stored as SHA-256 hashes, shown once, and revocable; revoking closes the token's tunnels.
- Tickets are Ed25519-signed, valid 60 seconds, bound to one account, tunnel and token.
- Every tunnel and token operation is scoped to the caller's account.
- Dashboard cookies use the `__Host-` prefix and state-changing dashboard requests must come from the
  exact dashboard origin, because tunnels live on sibling subdomains.
- The relay logs connection events only: never credentials, headers or bodies.
- The request inspector is off by default, keeps captures in the client's memory, and listens on 127.0.0.1 only.

## Roadmap

1. *(done)* relay, CLI, TypeScript SDK, MCP server, dashboard.
2. *(done)* WebSocket passthrough, request inspector, npm packaging, standalone binaries, release automation.
3. Debian/APT package, VS Code extension.
4. Python, Go, Rust, Dart and Java clients against [`CONTRACT.md`](packages/protocol/CONTRACT.md), with a
   shared conformance suite.

## Support

ExposePort is free and open source. If it saves you time, you can help keep the relay and development
going:

- [GitHub Sponsors](https://github.com/sponsors/exposeport) — one-time or monthly sponsorship
- [Open Collective](https://opencollective.com/exposeport) — transparent budgets and company sponsorships

Funds go toward relay hosting and bandwidth, maintenance, and the roadmap above.

## License

[MIT](LICENSE) — Copyright (c) 2026 Emmanuel Paul Elom
