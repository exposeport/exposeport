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
