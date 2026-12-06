# Development and maintenance

## Local checks

With Node.js 24:

```sh
npm ci
npm run check
docker build --tag passnip .
```

The app is maintained directly in `dist/`; there is no frontend build step. The Go container server uses only the standard library. CI builds and smoke-tests Linux/amd64 and Linux/arm64 images on native runners. The required `verify` check passes only after the application tests and both architecture builds succeed.

`.editorconfig` sets text formatting; `.gitattributes` preserves LF checkouts. Use `gofmt` for Go files; Docker builds check their formatting before running tests.

The Dockerfile includes OCI metadata. CI supplies `VERSION`, `REVISION`, and `SOURCE_URL` as build arguments. Local builds default to version `dev` and revision `unknown`; pass those arguments when building a release locally.

## Strength estimates

The indicator estimates entropy for the current settings, not a cracking time. Ratings are weak below 40 bits, fair below 64 bits, and strong at 64 bits or more. Character selection is uniform; inclusion–exclusion accounts for requiring each selected character type. When the length is smaller than the number of selected types, generation uses their combined alphabet without requiring every type. PINs have approximately 3.32 bits per digit, hex values 128 bits, and version 4 UUIDs 122 bits.

Base64 and unpadded Base64url encode random bytes; the length control counts bytes and entropy is exactly eight bits per byte. The default is 32 bytes (256 bits). For JWT HMAC keys, use at least 32 bytes for HS256, 48 for HS384, or 64 for HS512, and follow the consuming application’s encoding requirements. These are shared secrets, not signed JWTs.

Visibility stays selected for the session and is restored on a later visit only when Save settings is enabled. Generated values and custom characters stay in memory for the session. Every generation setting immediately replaces the current value.

## Repository policy

[The main ruleset](.github/main-ruleset.json) requires an up-to-date PR, the `verify` check, and resolved review discussions. It permits a solo maintainer to merge without a separate approval. Repository auto-merge and squash merging support Renovate's update PRs.

The hosted [Renovate GitHub App](https://github.com/apps/renovate) supplies scheduling and PR credentials; no Renovate workflow or personal token is needed. It must have access to this repository.

Branch protection must be active before `main` images publish. Publishing uses the built-in `GITHUB_TOKEN` with `packages: write`. The workflow does not bypass branch protection. Running **Verify** manually on protected `main` also rebuilds and publishes its current image.

To recover a failed numbered release with a corrected workflow, run **Verify** from protected `main` and set `release_tag` to the existing tag. The workflow checks out and tests that tag's source, validates its version and ancestry, and publishes images labelled with its actual commit. It does not move the tag. OCI provenance attestations are retained and excluded from the runnable-platform count.

## GitHub settings baseline

Reviewed 6 December 2026. Settings live in GitHub; the branch and version-tag rulesets are also recorded in [main-ruleset.json](.github/main-ruleset.json) and [release-ruleset.json](.github/release-ruleset.json). Editing those files alone does not apply a GitHub policy change.

| Area           | Configuration                                                                                                                                                                                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Features       | Issues and pull requests enabled. Wiki, Projects tab, Discussions, GitHub Pages, sponsorships, and template mode disabled. Documentation stays in Git.                                                                                                                          |
| Main           | Up-to-date PR, resolved discussions, required Actions `verify` check, and CodeQL merge protection for high/critical security alerts and error-severity alerts. No bypass actors; no force pushes or deletion. Separate approval count remains zero for solo maintenance.        |
| Merging        | Squash only, PR title and description as the commit message, auto-merge enabled, branch-update suggestions enabled, merged branches deleted.                                                                                                                                    |
| Version tags   | Existing and future `v*` tags cannot be updated or deleted. New tag creation remains allowed.                                                                                                                                                                                   |
| Releases       | Immutability enabled for future publications. Build and upload all assets while the release is a draft, then publish. Fix a published release with a new version.                                                                                                               |
| Actions        | GitHub-owned actions only, full commit SHA pins required, read-only default token, no workflow PR approvals, maintainer approval for all external fork workflows. Existing Renovate PRs originate in this repository.                                                           |
| Security       | Dependency graph, Dependabot vulnerability/security updates and malware alerts, secret scanning, push protection, and private reporting enabled. CodeQL default setup covers JavaScript, Go, and Actions, including weekly scans. Paid AI scans and agentic autofix remain off. |
| Retention      | Repository logs/checks retain the existing 90-day policy. Intermediate image artifacts expire after one day; published releases and images are retained.                                                                                                                        |
| Social preview | `docs/social-preview.png` is a screenshot of the site scaled to 1280×640. Upload it through Settings → General → Social preview when replacing it.                                                                                                                              |

Release immutability is not retroactive: v1.0.0–v1.2.0 release assets remain mutable, although their tags are protected by the version-tag ruleset. It also does not lock GHCR image tags; deploy by digest when that guarantee is needed. The release workflow skips already-published versions before changing their numbered images.

CodeQL alert [#1](https://github.com/forbish/passnip/security/code-scanning/1) was reviewed against 317b293 and dismissed as a false positive: the password-named localStorage key contains whitelisted preferences, while generated values remain in the separate `current` variable. The detection rule stays enabled. Generic secret patterns and automatic partner-token validity checks remain disabled; the current public-repository settings UI does not expose them.

Only the owner has direct collaborator access. No deploy keys, repository webhooks, Actions secrets/variables, or custom runners were present at review. Installed Apps include Codex, Renovate, Trunk, Cloudflare Workers and Pages, Komodo Webhook Manager, and Mermaid Diagram Sync Assistant. App access was retained: confirm which integrations are still needed before restricting their repository selection, rather than uninstalling them account-wide.

Use the repository Settings pages to review the baseline, or inspect the corresponding API state:

```sh
gh api repos/forbish/passnip/immutable-releases
gh api repos/forbish/passnip/actions/permissions
gh api repos/forbish/passnip/code-scanning/default-setup
gh api repos/forbish/passnip/rulesets
```

## Dependency updates

[Renovate](.github/renovate.json) opens weekly update PRs for Docker images, pinned GitHub Actions, and supported Node.js/Go version files. Minor, patch, digest, and pin updates enable GitHub auto-merge after required checks pass. Major updates require a maintainer to review the upstream changelog, make any adjustments, and merge manually. Auto-merge does not provide human changelog review.

Every PR runs application tests and a container build/smoke test. A successful push to protected `main` publishes the exact tested image as:

- `ghcr.io/forbish/passnip:latest`
- `ghcr.io/forbish/passnip:sha-<full-commit-sha>`

Main-image publishing is serialized, and superseded `main` builds skip publishing. Tag releases use separate concurrency groups. Dependency merges therefore refresh `latest` without a manual release or an application version bump. They do not restart running containers; pull and recreate the container to deploy an update. Numbered tags remain separate releases.

The intermediate CI image artifact expires after one day. Numbered images, commit images, and GitHub Releases are published deliverables; no registry deletion is automated.

## Numbered releases

`package.json` is the version source. Bump it with npm to synchronize the lockfile, footer, and `dist/version.txt`:

```sh
npm version patch --no-git-tag-version
npm run check
```

Commit the changes and merge through a PR. On the resulting `main` commit, push the matching version tag:

```sh
git tag -a v1.0.1 -m "Release v1.0.1"
git push origin v1.0.1
```

Use the actual package version. Tags must be stable `vX.Y.Z` versions matching `package.json`, and the commit must be reachable from `main`. Verification precedes publishing the versioned multiarch image, static archive, and SHA-256 checksum in a GitHub Release. Tag releases do not move `latest` back to an older commit. Docker Hub publishing is deferred.

## Dependency review — 4 December 2026

There are no npm or third-party Go packages to update. The following upstream releases and image digests were checked:

| Dependency         | Repository selection                                                             | Review                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------ | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js            | `.node-version`: `24`                                                            | Resolves the latest 24.x patch/minor in CI, currently [24.23.0](https://nodejs.org/en/blog/release/v24.23.0). Its Buffer/HTTP additions and test-runner changes require no application changes. Node 26 is a separate major upgrade.                                                                                                                                                                                   |
| Go build image     | `1.27.4-alpine3.24` with digest                                                  | Current tag digest matches the Dockerfile. Reviewed [Go 1.27 notes](https://go.dev/doc/go1.27) and [1.27.4 fixes](https://go.dev/doc/devel/release#go1.27.4); no server changes identified. `go 1.24` in `go.mod` is the minimum language version, not the compiler used by Docker.                                                                                                                                    |
| Distroless runtime | `static-debian13:nonroot` with digest                                            | Current registry digest matches the Dockerfile. [Upstream guidance](https://github.com/GoogleContainerTools/distroless) still supports static, non-root executables; this image has no shell or package manager.                                                                                                                                                                                                       |
| GitHub Actions     | checkout 7.0.1; setup-node 7.2.0; upload-artifact 7.0.2; download-artifact 8.0.2 | Latest stable releases at review time. Reviewed [checkout](https://github.com/actions/checkout/releases/tag/v7.0.1), [setup-node](https://github.com/actions/setup-node/releases/tag/v7.2.0), [upload-artifact](https://github.com/actions/upload-artifact/releases/tag/v7.0.2), and [download-artifact](https://github.com/actions/download-artifact/releases/tag/v8.0.2) changelogs; no workflow migration required. |

This is a dated review, not a guarantee about future dependency updates. The local Node installation may differ from CI's moving 24.x selection.

## Repository scope

`.openai/hosting.json` supports the existing hosted site. The browser icons and desktop/mobile background variants are all referenced by the app.
