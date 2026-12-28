import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { renderSkillModule } from '../../../scripts/build-skill-content.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..', '..');
const skillMd = readFileSync(join(here, '..', 'skills', 'exposeport', 'SKILL.md'), 'utf8');
const manifest = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8'));

function frontmatter() {
  const match = skillMd.match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(match, 'SKILL.md starts with YAML frontmatter');
  const fields = {};
  for (const line of match[1].split('\n')) {
    const m = line.match(/^([a-z-]+):\s+(.+)$/);
    assert.ok(m, `frontmatter line is a simple key: value pair: ${line}`);
    fields[m[1]] = m[2].trim();
  }
  return fields;
}

test('SKILL.md frontmatter follows the Agent Skills spec and folder name', () => {
  const fm = frontmatter();
  assert.equal(fm.name, 'exposeport');
  assert.match(fm.name, /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/);
  assert.ok(fm.description && fm.description.length > 0 && fm.description.length <= 1024);
  assert.equal(fm.license, 'MIT');
  assert.ok(fm.compatibility && fm.compatibility.length <= 500);
});

test('package.json packs the skill and shares the monorepo release version', () => {
  assert.ok(manifest.files.includes('skills'));
  assert.equal(manifest.publishConfig.access, 'public');
  assert.equal(manifest.license, 'MIT');
  const protocol = JSON.parse(readFileSync(join(root, 'packages', 'protocol', 'package.json'), 'utf8'));
  assert.equal(manifest.version, protocol.version);
});

test('the web app serves the exact SKILL.md bytes committed for npm (agent-skill.ts is up to date)', () => {
  const generated = readFileSync(join(root, 'apps', 'web', 'src', 'lib', 'agent-skill.ts'), 'utf8');
  assert.equal(
    generated,
    renderSkillModule(skillMd),
    'agent-skill.ts is stale — run `node scripts/build-skill-content.mjs` after editing SKILL.md',
  );
});

test('dashboard MCP config snippets are valid JSON and reference the real MCP package', async () => {
  const snippets = await import(pathToFileURL(join(root, 'apps', 'web', 'src', 'lib', 'agent-snippets.ts')).href);
  assert.ok(snippets.MCP_CLIENT_SNIPPETS.length >= 5);
  for (const item of snippets.MCP_CLIENT_SNIPPETS) {
    if (item.code.trim().startsWith('{')) {
      const parsed = JSON.parse(item.code);
      assert.ok(parsed.mcpServers?.exposeport || parsed.mcp?.servers?.exposeport, `${item.id} configures exposeport`);
    }
    assert.ok(!item.code.includes('xp_REAL'), 'snippets never contain real-looking tokens');
  }
  assert.match(snippets.AGENT_PROMPT, /start_tunnel/);
  assert.match(snippets.AGENT_PROMPT, /@exposeport\/cli/);
});
