// Builds the npm packages from scratch and packs them into release/npm. `pnpm pack` (not npm) replaces
// the workspace:* ranges with real versions.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { packages, releaseVersion, root } from './packages.mjs';

const out = join(root, 'release', 'npm');
const run = (args, cwd = root) => execFileSync('pnpm', args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });

releaseVersion();
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
// tsc does not remove output of deleted sources, and it must not be published.
for (const { dir } of packages) rmSync(join(dir, 'dist'), { recursive: true, force: true });
run(['build:libs']);
for (const { dir } of packages) run(['pack', '--pack-destination', out], dir);
