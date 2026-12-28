// The npm packages, in publish order: each may depend only on the ones before it. They share one version.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const packages = ['protocol', 'exposeport', 'mcp', 'skill'].map((dir) => {
  const path = join(root, 'packages', dir);
  const manifest = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'));
  return { dir: path, name: manifest.name, version: manifest.version };
});

/** The shared version. Throws if the packages disagree. */
export function releaseVersion() {
  const versions = new Set(packages.map((p) => p.version));
  if (versions.size !== 1) {
    throw new Error(`package versions differ: ${packages.map((p) => `${p.name}@${p.version}`).join(', ')}`);
  }
  return packages[0].version;
}

/** File name `pnpm pack` gives a package. */
export const tarballName = (p) => `${p.name.replace('@', '').replace('/', '-')}-${p.version}.tgz`;
