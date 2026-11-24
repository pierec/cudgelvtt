# 0053. Allow any npm 12 from 12.2.2

- **Status:** Proposed
- **Date:** 2026-11-24

## Context

ADR 0031 pinned Node and npm through `engines` and `.nvmrc`, and the client required npm 12.2.2 exactly: `client/package.json` named it in `engines` and `packageManager`, `client/.npmrc` sets `engine-strict=true`, and `tools/fetch_deps.py` compared the version string. Node 26.13.1 ships npm 12.2.3, so a clean checkout of `main` stopped building on an up-to-date machine, although nothing in the client had changed. Every npm patch release would do the same.

The exact pin guards less than it seems. `npm ci` installs exactly what the lockfile names and fails rather than rewriting it, whichever npm runs it. The supply-chain defences of ADR 0031 live in `client/.npmrc`, `tools/lockfile_check.py` and `npm audit signatures`, and need only an npm recent enough to honour `min-release-age` and `ignore-scripts`.

## Decision

This supersedes only the npm part of ADR 0031's toolchain pin; the rest of 0031 stands.

- `engines.npm` in `client/package.json` is the range `>=12.2.2 <13`. `engine-strict=true` stays, so `npm ci` enforces the whole range, floor included.
- `tools/fetch_deps.py` checks only that npm's major version matches the range's.
- `packageManager` is removed: it accepts only an exact version, and Node 26 ships no corepack to read it.
- Node stays at `>=26` through `engines` and `.nvmrc`, unchanged.

## Alternatives

- **Bump the exact pin to each new patch release.** It stays within ADR 0031, but the build breaks on every npm patch release until someone bumps it, and the bump protects nothing that `npm ci` and the lockfile do not.
- **Turn off `engine-strict`.** Builds would never break on npm's version, but nothing would refuse an npm too old to honour `.npmrc`'s defences.

## Consequences

- A fresh clone or worktree builds with whichever npm 12 its Node ships, from 12.2.2 on.
- A new npm 12 minor or patch release can change how `npm ci` behaves without a commit here. The lockfile check and the signature audit in every gate still catch a changed dependency set.
- npm 13 still stops the build, and moving to it is a deliberate `chore(deps)` change. If an npm 12 release breaks the build or weakens a `.npmrc` setting, raise the floor or pin again with a new record.
