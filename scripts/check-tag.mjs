// Fails unless the pushed tag (RELEASE_TAG) is `v` + the version in the packages.
import { releaseVersion } from './packages.mjs';

const expected = `v${releaseVersion()}`;
if (process.env.RELEASE_TAG !== expected) {
  console.error(`Tag ${process.env.RELEASE_TAG} does not match the packages (${expected}). Run pnpm release:version first.`);
  process.exit(1);
}
console.log(`Releasing ${expected}`);
