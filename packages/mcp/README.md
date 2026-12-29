# @exposeport/mcp

MCP server that lets AI agents open [ExposePort](https://exposeport.com) tunnels to a local HTTP port, for
example to receive a webhook during a test. Tools: `start_tunnel`, `list_tunnels`, `stop_tunnel`.

```json
{
  "mcpServers": {
    "exposeport": {
      "command": "npx",
      "args": ["-y", "@exposeport/mcp"],
      "env": { "EXPOSEPORT_TOKEN": "xp_..." }
    }
  }
}
```

Without `EXPOSEPORT_TOKEN` it uses the token saved by `exposeport login`. Needs Node.js 22 or newer.

`start_tunnel` options:

| Input | Type | Description |
|---|---|---|
| `port` | number (required) | Local HTTP port to forward (1–65535) |
| `name` | string | Stable tunnel name; omit for a temporary random name |
| `host` | string | Local host to forward to, default `127.0.0.1` |
| `hostHeader` | string | Rewrite the HTTP `Host` header sent to the local service: `"rewrite"` for `<host>:<port>` or an explicit value like `app.local:8080` |

`list_tunnels` takes no arguments; `stop_tunnel` takes `{ "name": "<name>" }`.
