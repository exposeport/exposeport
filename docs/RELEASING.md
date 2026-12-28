# Releasing

One version covers the three npm packages (`@exposeport/protocol`, `@exposeport/cli`, `@exposeport/mcp`) and the
standalone CLI binaries.

## Every release

```bash
pnpm release:version 0.2.2          # sets the version in all three packages
git commit -am "chore: release 0.2.2" && git push
git tag v0.2.2 && git push origin v0.2.2
```

The tag starts `.github/workflows/release.yml`: CI, packing, binaries for six platforms, a start-up check on
Linux, macOS and Windows, a GitHub release with `SHA256SUMS`, and last the npm packages if publishing is
switched on (repository variable `NPM_PUBLISH` set to `true`). A version with a suffix (`0.2.2-rc.1`) becomes
a pre-release and gets the npm tag `next`.

To rehearse without releasing anything, start the workflow by hand from the Actions tab. Locally:

```bash
pnpm release:pack                   # packs the npm packages, installs them in an empty directory, starts each
pnpm release:binaries darwin-arm64  # one binary, or all six without a name. macOS ones need a Mac
node scripts/publish-npm.mjs --dry-run
```

If publishing fails half-way, run the failed job again: versions already on npm are skipped.

## How npm publishing works

- Packages publish with **npm trusted publishing (OIDC)** from `release.yml`. Each package's npm settings
  name `scansio` / `exposeport`, workflow filename `release.yml`, with `npm publish` allowed. No npm token is
  stored in GitHub.
- `scripts/publish-npm.mjs` publishes `release/npm/*.tgz` in dependency order and skips versions already on npm.
- When adding a trusted publisher on npm for a new package, it must complete its first real CI publish within
  2 days or the configuration expires. Once validated, it stays valid.

## Limits to know about

- **The binaries are not signed by a known developer.** macOS (Gatekeeper) and Windows (SmartScreen) warn about
  downloaded copies (macOS binaries carry an ad-hoc signature). Avoiding that takes an Apple Developer ID with
  notarisation, and a Windows code-signing certificate. Installing via `npm install -g @exposeport/cli` avoids
  OS binary-quarantine prompts.
- Linux binaries need glibc. On Alpine use the npm package (`@exposeport/cli`).
- Each binary contains Node.js, in the versions pinned at the top of `scripts/build-binaries.mjs`. When a Node
  security fix matters to the CLI, raise them, start every binary once, and release again.
