// Installs the packed tarballs with npm in an empty directory, as a user would get them, and starts each.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { packages, releaseVersion, root, tarballName } from './packages.mjs';

const version = releaseVersion();
const dir = mkdtempSync(join(tmpdir(), 'exposeport-smoke-'));
const assert = (ok, message) => {
  if (!ok) throw new Error(message);
  console.log(`ok  ${message}`);
};

try {
  writeFileSync(join(dir, 'package.json'), '{"private":true,"type":"module"}');
  execFileSync('npm', ['install', '--no-audit', '--no-fund', ...packages.map((p) => join(root, 'release', 'npm', tarballName(p)))], {
    cwd: dir,
    stdio: 'inherit',
  });
  const bin = (name) => join(dir, 'node_modules', '.bin', name);
  assert(execFileSync(bin('exposeport'), ['--version'], { encoding: 'utf8' }).trim() === version, `exposeport --version prints ${version}`);

  writeFileSync(join(dir, 'sdk.js'), `
    import { connect, Inspector } from '@exposeport/cli';
    new Inspector();
    await connect({ port: 0 }).catch((e) => console.log(e.code));`);
  assert(execFileSync(process.execPath, ['sdk.js'], { cwd: dir, encoding: 'utf8' }).trim() === 'bad_request', 'the SDK imports and validates');

  const tools = await mcpTools(bin('exposeport-mcp'));
  assert(tools.join() === 'list_tunnels,start_tunnel,stop_tunnel', `the MCP server lists its tools: ${tools.join(', ')}`);

  const skillDir = join(dir, 'node_modules', '@exposeport', 'skill');
  const skillMd = readFileSync(join(skillDir, 'skills', 'exposeport', 'SKILL.md'), 'utf8');
  assert(
    existsSync(join(skillDir, 'LICENSE')) &&
      /^name: exposeport$/m.test(skillMd) &&
      JSON.parse(readFileSync(join(skillDir, 'package.json'), 'utf8')).version === version,
    '@exposeport/skill ships skills/exposeport/SKILL.md and LICENSE at the release version',
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}

function mcpTools(command) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, { stdio: ['pipe', 'pipe', 'inherit'] });
    const timer = setTimeout(() => done(new Error('the MCP server did not answer in 15 s')), 15_000);
    const done = (error, value) => {
      clearTimeout(timer);
      child.kill();
      if (error) reject(error);
      else resolve(value);
    };
    const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
    let buffer = '';
    child.on('error', done);
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const message = JSON.parse(line);
        if (message.id === 1) {
          if (message.result?.serverInfo?.version !== version) return done(new Error(`unexpected handshake: ${line}`));
          send({ method: 'notifications/initialized' });
          send({ id: 2, method: 'tools/list' });
        } else if (message.id === 2) done(null, message.result.tools.map((t) => t.name).sort());
      }
    });
    send({
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '0' } },
    });
  });
}
