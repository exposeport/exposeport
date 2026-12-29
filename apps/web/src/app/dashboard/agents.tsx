'use client';

import { useState } from 'react';
import { Code } from '@/components/site';
import { buttonVariants } from '@/components/ui/button-variants';
import {
  AGENT_PROMPT, LOGIN_COMMAND, LOGIN_WITH_TOKEN_COMMAND, MCP_CLIENT_SNIPPETS, SKILL_INSTALL_COMMAND, SKILL_NPM_COMMAND,
} from '@/lib/agent-snippets';

export function AgentSetup() {
  const [clientId, setClientId] = useState(MCP_CLIENT_SNIPPETS[0]!.id);
  const [copied, setCopied] = useState<string | null>(null);
  const client = MCP_CLIENT_SNIPPETS.find((item) => item.id === clientId) ?? MCP_CLIENT_SNIPPETS[0]!;

  async function copy(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied((current) => (current === key ? null : current)), 2000);
    } catch {
      // Clipboard can be blocked by browser permissions; the text stays selectable.
    }
  }

  const copyButton = (key: string, text: string, label = 'Copy') => (
    <button type="button" className={buttonVariants({ variant: 'outline', size: 'sm' })} onClick={() => void copy(key, text)}>
      {copied === key ? 'Copied' : label}
    </button>
  );

  return (
    <div className="space-y-8">
      <p className="text-sm text-muted-foreground">
        Let a coding agent open public URLs for your local ports and check webhook requests. Use the{' '}
        <strong className="font-medium text-foreground">MCP server</strong> for live tunnel tools, the{' '}
        <strong className="font-medium text-foreground">agent skill</strong> to teach your agent how to use ExposePort, or just{' '}
        <strong className="font-medium text-foreground">paste the prompt</strong> below into a chat.
      </p>

      <section className="space-y-4">
        <div>
          <h3 className="font-medium">1. Connect the MCP server <code className="font-mono text-sm font-normal text-muted-foreground">(@exposeport/mcp)</code></h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Tools: <code className="font-mono">start_tunnel</code> (open a tunnel), <code className="font-mono">list_tunnels</code>{' '}
            (state plus the last 20 requests&apos; method, path and status for tunnels this server started), and{' '}
            <code className="font-mono">stop_tunnel</code>. Runs locally over stdio with Node.js 22+.
          </p>
        </div>

        <div className="space-y-2">
          <p className="text-sm">Sign in once so the MCP server has a token without you pasting secrets into config files:</p>
          <div className="flex flex-wrap items-start gap-2">
            <Code className="min-w-0 flex-1">{LOGIN_COMMAND}</Code>
            {copyButton('login', LOGIN_COMMAND)}
          </div>
          <p className="text-xs text-muted-foreground">
            It prints a link and code to approve in your browser, and saves the token for both the CLI and MCP server. Prefer a specific token?
            Create one under <strong className="font-medium text-foreground">API tokens</strong> below and run{' '}
            <code className="font-mono">{LOGIN_WITH_TOKEN_COMMAND}</code> (replacing <code className="font-mono">xp_...</code>), or set{' '}
            <code className="font-mono">EXPOSEPORT_TOKEN</code> in your MCP client&apos;s env settings.
          </p>
        </div>

        <div className="space-y-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="MCP client">
            {MCP_CLIENT_SNIPPETS.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={item.id === client.id}
                className={buttonVariants({ variant: item.id === client.id ? 'default' : 'outline', size: 'sm' })}
                onClick={() => setClientId(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>{client.destination}</span>
            {copyButton(`mcp-${client.id}`, client.code, 'Copy config')}
          </div>
          <Code>{client.code}</Code>
          {client.note && <p className="text-xs text-muted-foreground">{client.note}</p>}
          <p className="text-xs text-muted-foreground">
            Restart or reconnect your MCP client after saving. Tunnels run only while the MCP server process runs — quitting or restarting
            your agent closes them, and the next session starts them again with <code className="font-mono">start_tunnel</code>. They do not
            appear in <code className="font-mono">list_tunnels</code> of a new server process (check <code className="font-mono">exposeport status</code> or
            the list above for account tunnels). You can also reserve a name under <a href="#tunnels" className="underline underline-offset-2">Tunnels</a> so
            its address stays the same.
          </p>
        </div>
      </section>

      <section className="space-y-3 border-t border-border pt-6">
        <div>
          <h3 className="font-medium">2. Install the agent skill <code className="font-mono text-sm font-normal text-muted-foreground">(@exposeport/skill)</code></h3>
          <p className="mt-1 text-sm text-muted-foreground">
            A reusable skill (<code className="font-mono">exposeport</code>) that loads automatically when your agent needs a tunnel. It covers the
            CLI, MCP tools, webhook testing, error codes and auth — no MCP setup required to use the CLI parts.
          </p>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          <Code className="min-w-0 flex-1">{SKILL_INSTALL_COMMAND}</Code>
          {copyButton('skill-wellknown', SKILL_INSTALL_COMMAND)}
        </div>
        <p className="text-xs text-muted-foreground">
          Uses the{' '}
          <a className="underline underline-offset-2 hover:text-foreground" href="https://github.com/vercel-labs/skills" target="_blank" rel="noreferrer">
            skills CLI
          </a>{' '}
          to install into Claude Code, Codex, Cursor, OpenCode and others. Equivalent from GitHub:{' '}
          <code className="font-mono">npx skills add exposeport/exposeport/packages/skill</code>. To keep the skill updated with your dependencies,
          install the npm package and sync:
        </p>
        <div className="flex flex-wrap items-start gap-2">
          <Code className="min-w-0 flex-1">{SKILL_NPM_COMMAND}</Code>
          {copyButton('skill-npm', SKILL_NPM_COMMAND)}
        </div>
        <p className="text-xs text-muted-foreground">
          On pnpm 12.11+, run <code className="font-mono">pnpm add -D @exposeport/skill</code> then{' '}
          <code className="font-mono">pnpm approve @exposeport/skill --capability skills</code> to link its skill natively. Package:{' '}
          <a className="underline underline-offset-2 hover:text-foreground" href="https://www.npmjs.com/package/@exposeport/skill" target="_blank" rel="noreferrer">
            @exposeport/skill on npm
          </a>.
        </p>
      </section>

      <section className="space-y-3 border-t border-border pt-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-medium">3. Or paste this prompt into your agent</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Works even before you install MCP or the skill: the agent will use MCP tools if present, or fall back to the CLI via <code className="font-mono">npx</code>.
            </p>
          </div>
          {copyButton('prompt', AGENT_PROMPT, 'Copy prompt')}
        </div>
        <Code className="whitespace-pre-wrap break-words text-xs">{AGENT_PROMPT}</Code>
      </section>
    </div>
  );
}
