# Releasing

One version covers the four npm packages (`@exposeport/protocol`, `@exposeport/cli`, `@exposeport/mcp`,
`@exposeport/skill`) and the standalone CLI binaries.

## Every release

```bash
pnpm release:version 0.2.2          # sets the version in all four packages
git commit -am "chore: release 0.2.2" && git push
git tag v0.2.2 && git push origin v0.2.2
```

The tag starts `.github/workflows/release.yml`: CI, packing, and — if publishing is switched on (repository
variable `NPM_PUBLISH` set to `true`) — the npm packages publish from Ubuntu right after CI. In parallel, six
platform binaries build (macOS ones need a macOS runner) and are smoke-tested before a GitHub release with
`SHA256SUMS` is created. npm therefore never waits on macOS runner capacity. A version with a suffix
(`0.2.2-rc.1`) becomes a pre-release and gets the npm tag `next`.

`packages/skill/skills/exposeport/SKILL.md` is also served by the web app at
`/.well-known/agent-skills/exposeport/SKILL.md` (for `npx skills add exposeport.com`). After editing it, run
`node scripts/build-skill-content.mjs` to regenerate `apps/web/src/lib/agent-skill.ts`; a test fails if they
drift.

To rehearse without releasing anything, start the workflow by hand from the Actions tab. Locally:

```bash
pnpm release:pack                   # packs the npm packages, installs them in an empty directory, starts each
pnpm release:binaries darwin-arm64  # one binary, or all six without a name. macOS ones need a Mac
node scripts/publish-npm.mjs --dry-run
```

If publishing fails half-way, run the failed job again: versions already on npm are skipped.

### If macOS runners never pick up `build`

GitHub's macOS arm64 pool can cancel a queued job after 15 minutes without acquiring a runner (`The job was
not acquired by Runner of type hosted`). The `npm` job does not wait on `build`, so npm is already published by
then. To still get the GitHub release binaries out, run on any Apple Silicon Mac at the release commit:

```bash
pnpm release:binaries
gh release create v0.2.3 release/binaries/* --repo exposeport/exposeport --verify-tag --generate-notes
```

(If CI's `github-release` job runs afterwards it will fail with "release already exists"; everything on npm and
on the release is already there.)

## How npm publishing works

- Packages publish with **npm trusted publishing (OIDC)** from `release.yml`. Each package's npm settings
  name `scansio` / `exposeport`, workflow filename `release.yml`, with `npm publish` allowed. No npm token is
  stored in GitHub.
- `scripts/publish-npm.mjs` publishes `release/npm/*.tgz` in dependency order and skips versions already on npm.
- When adding a trusted publisher on npm for a new package, it must complete its first real CI publish within
  2 days or the configuration expires. Once validated, it stays valid. npm only lets you configure a trusted
  publisher on a package that already exists: publish the first version of a new package once by hand
  (`npm publish --access public` with 2FA), run
  `npm trust github @exposeport/<pkg> --repo exposeport/exposeport --file release.yml --allow-publish --allow-stage-publish`, then cut a
  new patch release right away so CI validates OIDC within minutes.

## Limits to know about

- **The binaries are not signed by a known developer.** macOS (Gatekeeper) and Windows (SmartScreen) warn about
  downloaded copies (macOS binaries carry an ad-hoc signature). Avoiding that takes an Apple Developer ID with
  notarisation, and a Windows code-signing certificate. Installing via `npm install -g @exposeport/cli` avoids
  OS binary-quarantine prompts.
- Linux binaries need glibc. On Alpine use the npm package (`@exposeport/cli`).
- Each binary contains Node.js, in the versions pinned at the top of `scripts/build-binaries.mjs`. When a Node
  security fix matters to the CLI, raise them, start every binary once, and release again.
