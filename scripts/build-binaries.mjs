// Builds the standalone CLI for every platform into release/binaries, from one machine:
//   pnpm release:binaries                  all targets (macOS targets need a Mac, for codesign)
//   pnpm release:binaries darwin-arm64     only the named targets
//
// Each binary is an official Node.js executable with the bundled CLI injected (Node "single executable
// application"). The two versions below ship inside the binaries: raise them for Node security fixes.
// They are downloaded, so the Node running this script does not matter.
//
// Two versions, because neither works everywhere (seen on 2026-12-28, start each binary after a change):
// - Linux builds of Node 26 need libatomic.so.1, which minimal Debian and Ubuntu systems do not have.
// - Node 24 has no injector of its own, and postject breaks its Intel macOS executable (dyld aborts).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';
import { inject } from 'postject';
import { packages, releaseVersion, root } from './packages.mjs';

const NODE_NATIVE = 'v26.15.1'; // injected with `node --build-sea`
const NODE_POSTJECT = 'v24.24.0'; // injected with postject
const nodeFor = (target) => (target.startsWith('darwin') ? NODE_NATIVE : NODE_POSTJECT);

const TARGETS = ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win-arm64', 'win-x64'];

const version = releaseVersion();
const targets = process.argv.length > 2 ? process.argv.slice(2) : TARGETS;
for (const target of targets) {
  if (!TARGETS.includes(target)) throw new Error(`unknown target ${target}; one of ${TARGETS.join(', ')}`);
  if (target.startsWith('darwin') && process.platform !== 'darwin') throw new Error(`${target} must be built on macOS (codesign)`);
}

const out = join(root, 'release', 'binaries');
const work = join(root, 'release', 'work');
const cache = join(root, 'node_modules', '.cache', 'exposeport-node');
rmSync(out, { recursive: true, force: true });
rmSync(work, { recursive: true, force: true });
for (const dir of [out, work, cache]) mkdirSync(dir, { recursive: true });

async function download(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}
const folderOf = (version, target) => `node-${version}-${target}`;
const checksums = new Map(); // archive name -> SHA-256
for (const v of new Set([NODE_NATIVE, NODE_POSTJECT])) {
  const list = (await download(`https://nodejs.org/dist/${v}/SHASUMS256.txt`)).toString('utf8');
  for (const line of list.trim().split('\n')) {
    const [hash, name] = line.split(/\s+/);
    checksums.set(name, hash);
  }
}

/** Fetches a Node.js release archive, checked against its published SHA-256. */
async function nodeArchive(version, target) {
  const name = `${folderOf(version, target)}.${target.startsWith('win') ? 'zip' : 'tar.xz'}`;
  const path = join(cache, name);
  const valid = () => createHash('sha256').update(readFileSync(path)).digest('hex') === checksums.get(name);
  if (existsSync(path) && valid()) return path;
  writeFileSync(path, await download(`https://nodejs.org/dist/${version}/${name}`));
  if (!valid()) throw new Error(`checksum mismatch for ${name}`);
  return path;
}

/** Unpacks the executable and the licence of a Node.js release into `dir`. */
function unpackNode(version, target, archive, dir) {
  mkdirSync(dir, { recursive: true });
  const folder = folderOf(version, target);
  if (target.startsWith('win')) {
    execFileSync('unzip', ['-qj', archive, `${folder}/LICENSE`, `${folder}/node.exe`, '-d', dir]);
    return join(dir, 'node.exe');
  }
  execFileSync('tar', ['-xJf', archive, '-C', dir, '--strip-components=1', `${folder}/LICENSE`, `${folder}/bin/node`]);
  return join(dir, 'bin', 'node');
}

/** The given Node.js version for this machine: injected data must come from the version it goes into. */
async function hostNode(version) {
  const host = `${process.platform}-${process.arch}`;
  return unpackNode(version, host, await nodeArchive(version, host), join(work, `host-${version}`));
}

// ── the CLI as one CommonJS file, and the blob to inject ──
const bundle = join(work, 'cli.cjs');
const blob = join(work, 'cli.blob');
await build({
  entryPoints: [join(root, 'packages', 'exposeport', 'src', 'cli.ts')],
  outfile: bundle,
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  minifySyntax: true,
  define: { __EXPOSEPORT_VERSION__: JSON.stringify(version) },
  // Optional native add-ons of `ws`; it falls back to JavaScript without them.
  external: ['bufferutil', 'utf-8-validate'],
  // The only use of import.meta.url is the version lookup that `define` replaces.
  logOverride: { 'empty-import-meta': 'silent' },
});

// The archives redistribute Node.js and ws, whose licences ask to be included.
const wsLicense = readFileSync(join(packages.find((p) => p.name === '@exposeport/cli').dir, 'node_modules', 'ws', 'LICENSE'), 'utf8');

const seaConfig = (dir, extra) => {
  const path = join(dir, 'sea.json');
  writeFileSync(path, JSON.stringify({
    main: bundle,
    disableExperimentalSEAWarning: true,
    // Both would tie the result to the platform this script runs on.
    useCodeCache: false,
    useSnapshot: false,
    ...extra,
  }));
  return path;
};

const hosts = new Map();
for (const v of new Set(targets.map(nodeFor))) hosts.set(v, await hostNode(v));
if (hosts.has(NODE_POSTJECT)) {
  execFileSync(hosts.get(NODE_POSTJECT), ['--experimental-sea-config', seaConfig(work, { output: blob })], { stdio: 'inherit' });
}

async function buildTarget(target, archive) {
  const windows = target.startsWith('win');
  const mac = target.startsWith('darwin');
  const dir = join(work, target);
  const executable = unpackNode(nodeFor(target), target, archive, dir);
  writeFileSync(join(dir, 'THIRD_PARTY_LICENSES.txt'),
    `This program contains ws and Node.js.\n\n── ws ──\n\n${wsLicense}\n── Node.js ──\n\n${readFileSync(join(dir, 'LICENSE'), 'utf8')}`);

  const binary = join(dir, windows ? 'exposeport.exe' : 'exposeport');
  if (nodeFor(target) === NODE_NATIVE) {
    execFileSync(hosts.get(NODE_NATIVE), ['--build-sea', seaConfig(dir, { executable, output: binary })], { stdio: 'inherit' });
  } else {
    copyFileSync(executable, binary);
    await inject(binary, 'NODE_SEA_BLOB', readFileSync(blob), {
      sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
    });
  }
  chmodSync(binary, 0o755);
  // Ad-hoc signature: enough for macOS to run it, not a Developer ID.
  if (mac) execFileSync('codesign', ['--force', '--sign', '-', binary]);

  const name = `exposeport-${version}-${target}`;
  const files = [windows ? 'exposeport.exe' : 'exposeport', 'THIRD_PARTY_LICENSES.txt'];
  if (windows) execFileSync('zip', ['-q', join(out, `${name}.zip`), ...files], { cwd: dir });
  else execFileSync('tar', ['-czf', join(out, `${name}.tar.gz`), '-C', dir, ...files], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
  return `${name}.${windows ? 'zip' : 'tar.gz'}`;
}

const archives = await Promise.all(targets.map((target) => nodeArchive(nodeFor(target), target)));
const built = [];
for (const [i, target] of targets.entries()) {
  built.push(await buildTarget(target, archives[i]));
  console.log(`built ${built.at(-1)}`);
}
writeFileSync(join(out, 'SHA256SUMS'),
  built.map((file) => `${createHash('sha256').update(readFileSync(join(out, file))).digest('hex')}  ${file}\n`).join(''));
rmSync(work, { recursive: true, force: true });
