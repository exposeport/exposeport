// Plain strings shared by the dashboard UI (and checked in tests). Keep every JSON snippet valid JSON.parse input.

export const LOGIN_COMMAND = 'npx -y @exposeport/cli login';
export const LOGIN_WITH_TOKEN_COMMAND = 'npx -y @exposeport/cli login --token xp_...';
export const SKILL_INSTALL_COMMAND = 'npx skills add exposeport.com';
export const SKILL_NPM_COMMAND = 'npm install -D @exposeport/skill && npx skills sync -y';

export interface McpClientSnippet {
  id: string;
  label: string;
  /** Where this snippet goes. */
  destination: string;
  code: string;
  note?: string;
}

// Each snippet works with the token saved by `exposeport login` (no secret written into the config file).
// Adding EXPOSEPORT_TOKEN is explained in the surrounding copy and the note.
export const MCP_CLIENT_SNIPPETS: McpClientSnippet[] = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    destination: 'Run this command in a terminal (adds it to your user-wide Claude Code settings)',
    code: 'claude mcp add --transport stdio --scope user exposeport -- npx -y @exposeport/mcp',
    note: 'Or add it to .mcp.json in a project using the MCP JSON tab with "type": "stdio" added.',
  },
  {
    id: 'codex',
    label: 'Codex',
    destination: '~/.codex/config.toml (or .codex/config.toml in a trusted project)',
    code: `[mcp_servers.exposeport]
command = "npx"
args = ["-y", "@exposeport/mcp"]`,
    note: 'To pass a token explicitly instead of the saved login, add a line: env = { EXPOSEPORT_TOKEN = "xp_..." }',
  },
  {
    id: 'cursor',
    label: 'Cursor',
    destination: '.cursor/mcp.json in your project (or ~/.cursor/mcp.json globally)',
    code: `{
  "mcpServers": {
    "exposeport": {
      "command": "npx",
      "args": ["-y", "@exposeport/mcp"]
    }
  }
}`,
  },
  {
    id: 'vscode',
    label: 'VS Code',
    destination: '.mcp.json at your workspace root (Copilot native format) or ~/.copilot/mcp-config.json',
    code: `{
  "mcpServers": {
    "exposeport": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@exposeport/mcp"]
    }
  }
}`,
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    destination: 'opencode.json or opencode.jsonc in your project (or global opencode.json)',
    code: `{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "exposeport": {
        "type": "local",
        "command": ["npx", "-y", "@exposeport/mcp"]
      }
    }
  }
}`,
  },
  {
    id: 'mcp-json',
    label: 'MCP JSON',
    destination: 'Any MCP client that uses a top-level "mcpServers" object (Claude Desktop, Windsurf, etc.)',
    code: `{
  "mcpServers": {
    "exposeport": {
      "command": "npx",
      "args": ["-y", "@exposeport/mcp"]
    }
  }
}`,
    note: 'Add "env": { "EXPOSEPORT_TOKEN": "xp_..." } inside the "exposeport" object to use a specific token instead of the saved login.',
  },
];

export const AGENT_PROMPT = `Help me expose a local app with ExposePort so external services (for example webhooks) can reach it.

First ask me only for what you do not already know: the local port my app listens on and the callback/webhook path (if any).

Ways to use ExposePort (in order of preference):
1. If ExposePort's MCP tools are available in this session, use them:
   - start_tunnel({ port, name? }) returns the public "url". Omit "name" for a throwaway random name, or pass a valid name for a stable URL.
   - list_tunnels() lists tunnels started by THIS MCP server process, with state and recentRequests (the last 20 requests: method, path, status).
   - stop_tunnel({ name }) stops a tunnel this server started.
   Tunnels close when the MCP server exits, and stop_tunnel can only stop tunnels this server started.
2. Otherwise use the CLI via npx (Node.js 22+ required, no global install needed):
   - Check sign-in: npx -y @exposeport/cli status
   - If that fails with "unauthorized", ask me how to sign in:
     a) I give you an API token (starts with xp_) and you run: npx -y @exposeport/cli login --token <token>   (this validates and saves it), or
     b) You run: npx -y @exposeport/cli login in a background task, show me the verification URL and code it prints, and leave it running until I approve.
   - Start the tunnel in a background task: npx -y @exposeport/cli http <port>   (add --name <name> only if I want a stable address)
   - Keep that background task running while we test; its public URL is printed when connected.
3. If I ask you to set up ExposePort MCP permanently for future sessions, add an MCP server named "exposeport" running "npx -y @exposeport/mcp" to my client's MCP config (no token needed once logged in via the CLI), and remind me to restart the client. To install ExposePort's agent skill for future sessions, run: npx skills add exposeport.com

Rules:
- ExposePort forwards to a local server that is ALREADY running; it does not start my app. Check that the port responds locally first.
- Never invent a URL. Use the exact https:// URL from start_tunnel or the CLI output, then append my webhook/callback path.
- Tunnel names are 3-40 characters of lowercase letters, digits and single inner hyphens, starting and ending with a letter or digit.
- On MCP tool errors (isError: true), read the "error" code and "message" in the JSON text and fix the cause before retrying.
- Tell me the full public endpoint URL when it is ready. After our test, stop tunnels you started (stop_tunnel or stop the background CLI task) unless I ask to leave them running. Never stop tunnels I did not ask you to touch.

Full reference: https://github.com/exposeport/exposeport/blob/main/packages/skill/skills/exposeport/SKILL.md`;
