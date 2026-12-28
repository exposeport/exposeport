// pnpm release:version 0.2.0   Sets the version of every npm package. Commit the result, then tag v0.2.0.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { packages } from './packages.mjs';

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version ?? '')) {
  console.error('Usage: pnpm release:version <x.y.z>');
  process.exit(1);
}
for (const { dir, name } of packages) {
  const file = join(dir, 'package.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  manifest.version = version;
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`${name} ${version}`);
}
