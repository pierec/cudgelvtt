# 0060. VERSION names the release, and the build stamps its commit

- **Status:** Accepted
- **Date:** 2026-11-28

## Context

cudgelvtt is about to be released as 1.0.0, but nothing in the product says which build is running. An operator reading the log or a scrape, a member reporting a problem, and the person cutting a release all need one answer that agrees everywhere: `--version`, the metrics, the landing and join pages, and the board's help ([CONF-7], [CONF-6], [UI-83], [UI-84]). The suite runs one binary built from whatever tree the gate has, so it can check that every surface shows the same string, but not how a build arrives at it. ADR 0044 kept metrics unlabelled so that no chamber or member could leak into them, and the obvious way to expose a version to Prometheus is a labelled info metric.

## Decision

`VERSION` at the repository root holds the release number, a Semantic Versioning 2.0 version, and is the only source of truth. `tools/build_version.sh` derives the build's version from it:

- a clean tree whose HEAD carries tag `v$VERSION` builds as `X.Y.Z`;
- any other tree builds as `X.Y.Z+<short sha>`, with `.dirty` appended when the tree has uncommitted or untracked changes;
- a tree without git builds as `X.Y.Z`, and a tree without `VERSION` as `dev`.

The root Makefile computes the string once and exports it as `CUDGEL_VERSION`; the sub-Makefiles take it with `?=` so each also builds on its own. The server receives it through `-define:CUDGEL_VERSION=…` as a constant in `web`; the core knows nothing of versions. The client bundle receives it through Vite's `define`, read from the environment with `loadEnv`, and shows `dev` when it is unset. The bundle never falls back to reading `VERSION` itself, so a bundle built outside `make` cannot claim to be a release it is not, and no `@types/node` dependency is needed.

`cudgelvtt_build_info` is a gauge that always reads 1 and carries one label, `version`, escaped per the text format. It is the one labelled metric ([CONF-5e], [CONF-6b]). This departs from ADR 0044's "no labels" without weakening its reason: the label holds build data, never chamber, member, obol or address data, and has one value per process. The full string, sha and `.dirty` included, appears on public pages too; disclosing the commit was weighed and accepted.

`make tag` runs `tools/release_tag.py`:

- If tag `v$VERSION` already points at HEAD, it succeeds and does nothing, whatever the state of the tree, since it creates nothing.
- If the tag points at another commit, it refuses; it never moves, deletes or forces a tag.
- Before creating a tag it requires a clean tree, a semver `VERSION`, and a `## [X.Y.Z] - YYYY-MM-DD` CHANGELOG heading with content. It creates an annotated tag whose message is that section.
- It never pushes; it prints the `git push origin vX.Y.Z` command.

The derivation and the tag policy are tooling: pytest tests in temporary git repositories cover them, and `make test` runs those tests. Scenarios compare every surface with the binary's own `--version` output and never name a release number.

## Alternatives

- **The CHANGELOG's latest heading as the source.** It couples the build to Markdown parsing, and `[Unreleased]` has no number. Rejected.
- **`git describe` alone.** It needs a tag before any build has a version, gives nothing without git, and a shallow clone describes wrongly. Rejected for a file plus the sha.
- **Version only in the log, or as unlabelled numeric gauges for major, minor and patch.** The log is not contract (ADR 0043), and numeric gauges cannot carry a pre-release or the sha. Rejected.
- **Setting `VERSION` to `X.Y.(Z+1)-dev` right after each release.** Builds after a release would then rank below the next release instead of equal to the last. It adds a step to every release. Rejected for now; see Consequences.
- **A client fallback reading `../VERSION`.** It reports a plain release number for an untagged, dirty build and can disagree with the server. Rejected.
- **A `<meta name="generator">` tag on every page.** Nothing reads it, and it adds one more public disclosure. Rejected.

## Consequences

One string identifies a build everywhere, and a support report can name its exact commit. Builds from main after a release report `X.Y.Z+<sha>`, which semver precedence ranks equal to the release `X.Y.Z` though they hold unreleased changes; the sha tells them apart, and this is accepted. Renaming the metric or its label is a spec change. Detecting a client bundle that disagrees with its server would need the version on the wire, and is left for a later change. Revisit if releases become frequent enough that the `-dev` convention pays for its extra step, or if a second labelled metric is ever wanted, which would need its own privacy answer.
