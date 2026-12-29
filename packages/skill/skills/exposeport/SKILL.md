---
name: exposeport
description: Expose a local HTTP server on a public HTTPS URL with ExposePort and test webhooks end to end. Use when the user wants to expose localhost or a port to the internet, get a public URL for a dev server, receive webhooks (Stripe, GitHub, Slack, etc.) on a local handler, or set up and use the ExposePort MCP server (@exposeport/mcp), CLI (@exposeport/cli), or agent skill on exposeport.com.
license: MIT
compatibility: Requires Node.js 22 or newer and internet access to exposeport.com (or EXPOSEPORT_API_URL), using either the ExposePort MCP server or npx for the CLI.
---

# ExposePort tunnels for agents

ExposePort forwards `https://<name>.exposeport.com` (and reserved/custom domains) to `http://<host>:<port>` on the
machine running the tunnel. HTTP and WebSocket traffic pass through. It does **not** start the local app for you.

Free-plan defaults: **5 tunnels online at once**, reserved names kept until released (temporary names are deleted
after 24 hours offline), up to 3 custom domains per account, no session time limit. Limits are enforced per account.

## 1. Authentication (do this before starting tunnels)

Never guess or invent a token. Tokens start with `xp_` and belong to one account.

Token lookup order for both MCP and CLI: `EXPOSEPORT_TOKEN` environment variable, then the token saved by
`exposeport login` (`~/.config/exposeport/config.json` or `$XDG_CONFIG_HOME/exposeport/config.json` on macOS/Linux,
`%APPDATA%\exposeport\config.json` on Windows).

- **Already signed in?** If `exposeport status` (or `npx -y @exposeport/cli status`) lists tunnels instead of failing
  with `unauthorized`, auth already works. The MCP server also uses this saved login when `EXPOSEPORT_TOKEN` is unset.
- **Non-interactive sign-in with a token from the user** (best in agents):
  `npx -y @exposeport/cli login --token xp_PASTE_REAL_TOKEN`
  This verifies the token with the server and saves it to disk with `0600` permissions. You can then omit `env` or
  `EXPOSEPORT_TOKEN` from MCP configs so secrets never sit in config files.
- **Interactive sign-in** (user has an account but no token handy):
  Run `npx -y @exposeport/cli login` in a background shell. It prints a verification URL and a code and polls until
  the user approves. Give the user the URL and code immediately and **leave the process running**. If it exits with
  `login_expired`, run it again and give the user the fresh code.
- **New user with no account:** tell them to create a free account at `https://exposeport.com/sign-in` (dashboard at
  `https://exposeport.com/dashboard`, API tokens section) and either run `exposeport login` themselves or create a
  token and give it to you for `login --token` or `EXPOSEPORT_TOKEN`.
- **Self-hosted or dev control plane:** set `EXPOSEPORT_API_URL` (default is `https://exposeport.com`).

## 2. Using the ExposePort MCP tools

If tools named `start_tunnel`, `list_tunnels`, and `stop_tunnel` from the `exposeport` MCP server are available, prefer
them. (`start_tunnel` below refers to ExposePort's tool — confirm its schema matches before calling.)

### `start_tunnel`
Input: `{ "port": number, "name"?: string, "host"?: string, "hostHeader"?: string }`
- `port` (required): integer 1–65535 of the local HTTP server.
- `name` (optional): tunnel name. Rules: 3–40 chars, lowercase letters/digits plus single inner hyphens, must start and
  end with a letter or digit (no leading/trailing hyphen, no `--`), and not a reserved word (`api`, `app`, `test`,
  `dev`, `status`, `tunnel`, `exposeport`, etc.). Omit `name` for a throwaway random name like `brisk-otter-1a2b3c`.
- `host` (optional): local host to forward to, default `127.0.0.1`.
- `hostHeader` (optional): rewrite the HTTP `Host` header sent to the local service. `"rewrite"` uses `<host>:<port>`;
  pass an explicit value like `app.local:8080` for local virtual hosts that validate `Host`. `X-Forwarded-Host` is preserved.

Returns text JSON `{ "name", "url", "forwardsTo", "note" }`. Always read `url` from the JSON result, not the input.
Starting a `name` that this server is already running replaces that tunnel.

### `list_tunnels`
Input: `{}` (no arguments).
Returns `{ "tunnels": [ { "name", "url", "forwardsTo", "state", "requestsSeen", "recentRequests" } ] }`.
- Only lists tunnels **started by this MCP server process** — not tunnels opened by the CLI or another client.
- `state` is `online`, `reconnecting`, or `closed (<reason>)`.
- `recentRequests` holds at most the **last 20** `{ method, path, status, at }` entries. It never includes headers or
  bodies. Use it to check whether a webhook arrived and whether your handler returned 2xx or 5xx.

### `stop_tunnel`
Input: `{ "name": string }`
Stops a tunnel started by this server (returns `{ "stopped", "note" }`, or an error with code `not_found` if this
server did not start it). Stopping frees the concurrent-tunnel slot; the name stays reserved to the account.

### Lifecycle and error rules
- Tunnels live inside the MCP server process. They close when `stop_tunnel` is called or when the MCP server exits
  (client quit, config reload, crash, machine restart). After an MCP server restart, call `start_tunnel` again.
- On failure a tool returns `isError: true` with text JSON `{ "error": "<code>", "message": "..." }` (or code
  `internal_error`). Never treat an error result as success or invent a URL from the requested name.

## 3. Using the CLI instead (no MCP configured, or you need persistence/inspection)

Run any command without a global install via `npx -y @exposeport/cli ...`, or install once with
`npm install -g @exposeport/cli` to use `exposeport ...` directly. Both need Node 22+.

- **Start a tunnel:** `exposeport http <port> [--name <name>] [--host <host>] [--host-header <value>] [--inspect] [--inspect-port <port>]`
  - Runs in the **foreground** and prints the public URL when connected. Launch it with your shell's background-task
    mode and keep the task running for as long as the tunnel is needed. Stop it with SIGINT/SIGTERM (or stop the
    background task). After starting, confirm the URL appears in its output before reporting it to the user.
  - `--host-header <value>` rewrites the HTTP `Host` header sent to the local service. Use `"rewrite"` for
    `<host>:<port>`, or an explicit value like `app.local:8080` when a local virtual host validates `Host`;
    `X-Forwarded-Host` is preserved.
  - `--inspect` starts a local request inspector at `http://127.0.0.1:4040` (with headers and bodies, plus replay).
    Use this when the user needs to see webhook payloads or replay requests. Without explicit `--inspect-port`, it
    tries 4040–4049 if busy; an explicit busy `--inspect-port` fails with `port_in_use`.
- **Account-wide status:** `exposeport status` — prints `N of M tunnels online` and every tunnel/reserved name on the
  account (`online`, `offline`, or `unknown`, plus `(temporary name)`). Use this to find tunnels not owned by your MCP
  server. Do not release or stop the user's other tunnels without asking.
- **Reserve / release names:** `exposeport reserve <name>` keeps a name without running a tunnel;
  `exposeport release <name>` gives it up (frees a reserved-name slot).
- **Custom domains:** `exposeport domains` lists them; `exposeport domains add <domain> <reserved-name>` attaches a
  domain to a reserved name and prints the DNS records; `exposeport domains verify <domain>` checks DNS and enables
  it (exits non-zero until status is `active` — on Cloudflare tell the user to use DNS-only/grey cloud); and
  `exposeport domains remove <domain>` removes it.
- **Global flag/env:** `--api <url>` or `EXPOSEPORT_API_URL` overrides `https://exposeport.com`.

## 4. Recipe: webhook test from start to finish

1. Confirm the local server is running and which path receives webhooks (ask the user if unknown). Check locally with
   `curl -i http://127.0.0.1:<port>/` if helpful — a 404 from the root path still proves the port is listening.
2. Ensure auth works (see section 1). Start a tunnel on that port: use `start_tunnel` (omit `name` for one-off tests,
   or pass a memorable valid `name` if the provider needs a stable URL), or run `exposeport http <port> --name ...` in
   a background task.
3. Append the app's webhook path to the returned public `url` — for example `https://<name>.exposeport.com/webhooks/stripe`
   — and give that full HTTPS endpoint to the external service (provider dashboard, CLI `listen`/`forward` command,
   etc.). Never send live payment/webhook events unless the user asked.
4. Ask the user (or the provider's test trigger) to send a test event. With MCP, poll `list_tunnels` and inspect
   `recentRequests` for the expected method and path and a 2xx `status`. If status is 4xx/5xx, report the status code and
   check the local app logs or signature secret; MCP cannot show the body. For payloads/replay use `--inspect`.
5. Clean up: call `stop_tunnel` (or stop the background CLI task) when the test is done, unless the user asks to keep
   it running. Only stop tunnels you started.

## 5. Setting up the ExposePort MCP server for a user

If the user asks you to add ExposePort MCP to their client and you have file/shell access to that config, edit the file
for them (create parent directories if missing, merge with existing keys, never overwrite unrelated servers). Prefer
omitting `EXPOSEPORT_TOKEN` after running `login --token` or `login` so no secret is written to disk in plaintext
config or committed to git. If you put a real token in `env`/`environment`, never commit it (use `.gitignore` or
environment interpolation).

- **Claude Code (CLI, simplest):**
  `claude mcp add --transport stdio --scope user exposeport -- npx -y @exposeport/mcp`
  With token: `claude mcp add --transport stdio --scope user --env EXPOSEPORT_TOKEN=xp_... exposeport -- npx -y @exposeport/mcp`
  (Use `--scope project` instead of `--scope user` for one project, or project `.mcp.json` with the generic JSON below
  plus `"type": "stdio"`.)
- **Generic MCP JSON** (Cursor `.cursor/mcp.json` or `~/.cursor/mcp.json`, Claude Desktop, Windsurf, and most others):
  ```json
  {
    "mcpServers": {
      "exposeport": {
        "command": "npx",
        "args": ["-y", "@exposeport/mcp"],
        "env": { "EXPOSEPORT_TOKEN": "xp_REPLACE_ME" }
      }
    }
  }
  ```
  Delete the `"env"` line to use the saved `exposeport login` token instead.
- **VS Code / GitHub Copilot** (native Copilot format in workspace-root `.mcp.json` or `~/.copilot/mcp-config.json`;
  uses top-level `mcpServers` and `"type": "stdio"`):
  ```json
  {
    "mcpServers": {
      "exposeport": {
        "type": "stdio",
        "command": "npx",
        "args": ["-y", "@exposeport/mcp"],
        "env": { "EXPOSEPORT_TOKEN": "xp_REPLACE_ME" }
      }
    }
  }
  ```
- **OpenAI Codex** (`~/.codex/config.toml` or trusted project `.codex/config.toml`):
  ```toml
  [mcp_servers.exposeport]
  command = "npx"
  args = ["-y", "@exposeport/mcp"]
  # Omit env to use the saved exposeport login token.
  env = { EXPOSEPORT_TOKEN = "xp_REPLACE_ME" }
  ```
- **OpenCode (V2 config, `opencode.jsonc` or `opencode.json`; servers live under `mcp.servers`):**
  ```jsonc
  {
    "$schema": "https://opencode.ai/config.json",
    "mcp": {
      "servers": {
        "exposeport": {
          "type": "local",
          "command": ["npx", "-y", "@exposeport/mcp"],
          // Optional; omit "environment" to use the saved exposeport login token.
          // "{env:EXPOSEPORT_TOKEN}" reads from the shell environment (not $VAR syntax).
          "environment": { "EXPOSEPORT_TOKEN": "{env:EXPOSEPORT_TOKEN}" }
        }
      }
    }
  }
  ```
  CLI equivalent: `opencode mcp add exposeport -- npx -y @exposeport/mcp` (add `--env EXPOSEPORT_TOKEN=...` before `--`
  if you want a token in env).

After changing MCP config, tell the user to **restart/reconnect the MCP client** so the new server is spawned. Then
call `list_tunnels` (should return `{"tunnels":[]}` — proves the process runs, but does not check auth) and verify
auth by starting a real tunnel or running `exposeport status`.

## 6. Error codes and what to do

| Code | Meaning | What to do |
|---|---|---|
| `unauthorized` | Missing, invalid, or revoked token | Run `login --token` with a valid token or `exposeport login`, or fix `EXPOSEPORT_TOKEN`. |
| `name_taken` | Another account owns this name | Pick a different `name` or omit `name`. |
| `name_invalid` | Bad name format (or bad port/`bad_request`) | Use 3–40 chars, start/end alphanumeric, single inner hyphens; check port is 1–65535. |
| `name_reserved` | Reserved platform word (`api`, `dev`, etc.) | Pick a different name. |
| `tunnel_limit` | Concurrent online limit reached (default 5) | Call `stop_tunnel` on one of your tunnels, or run `exposeport status` and ask the user which other tunnel to stop from its client or the dashboard. |
| `name_limit` | Reserved-name limit reached (default 20) | Run `exposeport release <name>` on unused reserved names, with the user's OK. |
| `token_limit` | Token limit reached when running `login` | Ask user to revoke an old token in the dashboard API tokens section, then log in again. |
| `tunnel_released` / `tunnel_closed` | Tunnel closed or name released | Start again if still owned, or check `exposeport status`. |
| `account_suspended` | Account suspended by abuse controls | Tell the user; do not retry loops. Contact `abuse@exposeport.com` if they believe it is a mistake. |
| `network_error` / `relay_unavailable` | Network or relay temporarily unreachable | Retry once after a few seconds; check internet and `EXPOSEPORT_API_URL`. |
| `login_expired` | Device login code expired | Run `exposeport login` again and give the user the fresh URL and code. |
| `not_found` | `stop_tunnel` name not started by this server | Call `list_tunnels` for this server's tunnels; use `exposeport status` for account tunnels. |

Public URLs on ExposePort can also return relay HTTP errors to visitors: HTTP 404 `tunnel_offline` (client
disconnected — check `list_tunnels` `state` or whether your background `exposeport http` task is still running),
`unknown_host`, HTTP 429 `tunnel_rate_limited`, HTTP 503 `tunnel_busy` / `relay_busy`, HTTP 413 `request_too_large`.
Rate limits protect fair use — back off rather than hammering.

## Security reminders

- A tunnel exposes a local service to the public internet. Only tunnel ports the user asked to expose. Confirm before
  exposing admin panels, databases, Docker sockets, or anything without authentication.
- Do not paste real `xp_...` tokens into URLs, commit messages, issues, or chat logs you do not need to share. Never
  commit config files containing real tokens.
