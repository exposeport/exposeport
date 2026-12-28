// Publishes release/npm to the npm registry, in dependency order. Safe to run again after a partial
// failure: versions that are already there are skipped. `--dry-run` checks without publishing.
import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { packages, releaseVersion, root, tarballName } from './packages.mjs';

const version = releaseVersion();
const dryRun = process.argv.includes('--dry-run');
for (const p of packages) {
  const seen = spawnSync('npm', ['view', `${p.name}@${version}`, 'version'], { encoding: 'utf8' });
  if (seen.status === 0 && seen.stdout.trim() === version) {
    console.log(`${p.name}@${version} is already published`);
    continue;
  }
  if (seen.status !== 0 && !seen.stderr.includes('E404')) throw new Error(`could not check ${p.name}: ${seen.stderr}`);
  execFileSync('npm', [
    'publish', join(root, 'release', 'npm', tarballName(p)), '--access', 'public',
    '--tag', version.includes('-') ? 'next' : 'latest', ...(dryRun ? ['--dry-run'] : []),
  ], { stdio: 'inherit' });
}
