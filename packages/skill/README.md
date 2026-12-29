# @exposeport/skill

An [Agent Skill](https://agentskills.io/specification) that teaches AI coding agents how to use
[ExposePort](https://exposeport.com) tunnels (`start_tunnel`, `list_tunnels`, `stop_tunnel`, the `exposeport` CLI,
webhook testing, auth, client MCP setup, and error codes).

The skill lives at `skills/exposeport/SKILL.md` (`name: exposeport`) and is self-contained — a single file.

## Install

### `skills` CLI (Claude Code, Codex, Cursor, OpenCode, and other agents)

Install from `exposeport.com` (RFC 8615 well-known discovery) or straight from GitHub:

```bash
npx skills add exposeport.com
# or pin to the path in the repo:
npx skills add exposeport/exposeport/packages/skill
```

The CLI lets you pick which agents to install for (`.claude/skills/exposeport`, `.agents/skills/exposeport`, …).
Pass `-y` and `-a <agent>` (for example `-a claude-code`) to run without prompts.

### Keep it updated through npm

Install as a dev dependency and sync into agent directories with `skills`:

```bash
npm install -D @exposeport/skill
npx skills sync -y
```

With **pnpm 12.11+**, pnpm links approved package skills natively without `skills sync`:

```bash
pnpm add -D @exposeport/skill
pnpm approve @exposeport/skill --capability skills
# or set permissions in pnpm-workspace.yaml:
# permissions:
#   '@exposeport/skill': { skills: true }
```

### Manual

Copy `skills/exposeport` into your agent's skills directory, e.g. `.claude/skills/exposeport` in a project or
`~/.claude/skills/exposeport` for yourself.

## Use

Once installed, agents pick up the skill automatically when you ask for a tunnel, a public URL for localhost, or a
webhook test — for example:

> Expose my app on port 3000 with ExposePort so Stripe can deliver test webhooks to it.

## License

MIT — Copyright (c) 2026 Emmanuel Paul Elom
