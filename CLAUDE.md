# cudgelvtt

A self-hosted, single-binary shared board for theatre-of-the-mind RPGs. Join with a chamber id and obol; no accounts or roles. Clients POST ops, the server orders and persists them, and SSE broadcasts them.

## Layout

- `server/` — the Odin server. In `server/src/`, `main.odin` wires everything. `core/` is the transport-agnostic domain and owns the persistence port; `web/` (HTTP, SSE, JSON, pages) and `store/` (SQLite, images) depend on it, never the reverse.
- `client/` — the browser client: strict TypeScript, Svelte 5, Vite (ADR 0031). `src/domain/` is framework-free (no Svelte, no `document`/`window`), `src/render/` turns the model into the render list and paints it, `src/board/` and `src/state/` hold the Svelte widgets and runes store. `make build` bundles it into `out/client/`, which the binary embeds.
- `client/Makefile` and `server/Makefile` build and test each side; the root `Makefile` orchestrates them and owns the acceptance tooling. Both write into the root `out/`.
- `tests/features/` — **the executable spec.** One Gherkin file per spec section.
- `tests/steps/` — pytest-bdd step definitions and fixtures.
- `spec/vtt-spec.md` — intent, rationale, architecture (§ARCH), and the ID registry. `spec/vtt-decisions.md` — its version-by-version decision log. `spec/vtt-testing.md` — test decisions and step conventions.
- `spec/adr/` — why a hard-to-reverse choice was made. `spec/vtt-defects.md` — work parked for a human decision. `spec/vtt-backlog.md` — follow-ups for later; never blocks the gate.
- `acceptance.md` — generated status matrix. Never edit it by hand.

## Commands

| Command | Purpose |
|---|---|
| `make build` | Build `out/cudgelvtt` |
| `make test` | Odin and Vitest unit tests |
| `make client-check` / `make client-test` | Type-check the client (svelte-check, tsc) / run only its Vitest unit tests |
| `make lockfile-check` / `make client-audit` | Check the npm lockfile's sources and install scripts / registry signatures and advisories |
| `make test-bdd` | Acceptance suite; narrow with `ARGS='-m "ops and http"'` |
| `make spec-coverage` | Check traceability and regenerate `acceptance.md` from the last run; after a narrow run, use `make gate` before committing it |
| `uv run tools/spec_coverage.py --todo` | List spec IDs that are not green |
| `uv run tools/spec.py <ID…>` | Print spec entries by ID or glob (`FRAME-*`); `--scenarios` adds their scenarios and status, `--find "words"` and `--outline UI` list entries by topic or section, `--conventions` the step conventions, `--steps "words"` the step definitions whose pattern has them (`file:line @type pattern`), `--testing [heading]` one `vtt-testing.md` section, `--failed` the last run's failures |
| `make check` / `make check-arch` | Type-check / verify package dependencies |
| `make gate` | Decide whether the tree may be committed: no scenario lost since `HEAD`, running only the checks and the suite a changed path reaches; `FULL=1` forces them |
| `make gate FINAL=1` | Decide whether a branch may merge: also every scenario green and nothing open in `spec/vtt-defects.md`, judged on the branch's diff from `main` |
| `make readme-shots` | Build, then retake the README screenshots in `doc/screenshots/`; one shot with `ARGS=board` |
| `make tag` | Tag the release named by `VERSION` with its `CHANGELOG.md` section; never pushes |
| `uv run tools/land.py <branch>` | Land a branch on main: rebase onto main, run `FINAL=1` unless a recorded pass matches the tip's tree, fast-forward, remove its worktree and branch; `--dry-run`, `--keep`, `--gate` (also `make land BRANCH=<branch>`) |
| `make prune-worktrees` | List worktrees whose branch is merged into main; `ARGS=--yes` removes them and their branches |
| `make hooks` | Install the pre-commit guard (once per clone) |
| `/change <description>` | Take one change from an idea to a branch ready to merge, through the agents and the gate |
| `/experiment <idea>` | Explore an uncertain idea in throwaway worktrees and produce a handover prompt for `/change` |
| `/tidy-branch [branch]` | Fold bug fixes and iterations into the commits that introduced them before merging |
| `/release [X.Y.Z]` | Cut a release from `main`: the release commit on its own branch, the gate, and `make tag` after the merge; never pushes |
| `/retro [N \| since:YYYY-MM-DD]` | Review recent Claude Code and pi sessions and propose ranked changes to the agent factory; reports in the terminal only |

## Sources of truth

Scenarios decide what the product does. The spec explains why and owns the IDs. If they disagree, one of them has a defect: stop and raise it, don't silently pick one.

**Protected without explicit user approval:** `tests/features/**`, `spec/vtt-spec.md` and `spec/vtt-decisions.md`. Do not edit, weaken, skip, or delete a scenario to make progress, and do not add `@wip` to hide one. If a scenario looks wrong or unimplementable, park it in `spec/vtt-defects.md` with your reasoning and continue with other work; stop when nothing else can progress. Spec IDs are immutable; withdraw with a tombstone.

Something noticed that is not part of the current change and needs no decision, such as a refactoring follow-up or a neighbouring bug, goes in `spec/vtt-backlog.md` as one line. Only what must stop the branch goes in `spec/vtt-defects.md`.

Step definitions in `tests/steps/` are ordinary code that may change, but a `Then` must really assert. Follow the step conventions in `spec/vtt-testing.md`.

## Development loop

v1's milestones are done. Work arrives as small, independent changes, with no planned backlog; follow-ups noticed along the way go in `spec/vtt-backlog.md`.

Every change, chores and docs included, is made in a linked worktree on its own branch off `main`: `git worktree add -b <type>/<slug> ../cudgelvtt-<slug> main`, where `<type>` is a commit type. The main checkout stays on `main` and only receives merges; a guard (`tools/worktree_guard.py`, `.pi/extensions/agent-guard.ts`) refuses agent edits to tracked files and commits there.

Behavior changes go through `/change`: the contract agreed with the user and committed first, then the implementation, an independent review, the gate, and landing with `tools/land.py`. Subagents shape, implement and review; the parent session orchestrates. When the outcome is uncertain, especially for look and feel, `/experiment` runs first; a prototype is evidence, never a contract. Chores skip the contract: `make gate` before each commit but the last, `make gate FINAL=1` after it, then land.

### The gate

`make gate` picks its checks from the changed paths: since `HEAD`, or with `FINAL=1` since the merge-base with `main`. A path that reaches the suite gets the cheap tier: type checks, vet, the architecture check, unit and tool tests, lockfile and signature checks, step lint, and with `FINAL=1` the npm audit. When only suite-free tools changed, it runs just the tool tests, step lint and the lockfile check; when only docs and harness changed, none of these. `VERSION` counts as suite-free, since merges are serialized and `main` is already gated: whenever it changes, the gate runs `release_tag.py --check`, which holds it to semver with a dated CHANGELOG section and an unused tag. The protected-file and escape-hatch checks always run. It builds and runs the transport checks and the acceptance suite only when a changed path can reach them; with `FINAL=1` it also requires every scenario green and nothing open in `spec/vtt-defects.md`. `SUITE_FREE_DIRS` and `SUITE_FREE_FILES` in `tools/gate.py` list the paths that cannot; any other path counts as reaching the suite. A new tool that neither the build, the suite nor the gate uses belongs in that list. When the only such path is `tools/spec_coverage.py`, the gate instead checks that it regenerates the committed `acceptance.md` byte for byte. `FINAL=1` also skips the suite when nothing that reaches it changed since the last passing `FINAL=1` run in the worktree. `FULL=1` forces every check and the suite.

## Architectural decisions

Write a one-page record in `spec/adr/`, from `0000-template.md`, when a dependency is chosen, the package dependency rule or a storage or wire format changes, or the implementation would depart from §ARCH or an accepted ADR. Agents write `Proposed` and continue if the choice is reversible; the user accepts them before the branch merges. Accepted records are immutable, so a change of mind is a new record that supersedes the old one.

## Commits

Conventional commits, with types narrowed to `feat`, `fix`, `test`, `doc`, `chore`, `ci`. Commit each logical piece once its tests pass, before moving on. One logical change per commit; never bundle unrelated edits such as feature files and docs. Do not add a `Co-Authored-By: Claude` line to commit messages.

Approved spec and scenario changes go in their own commits ahead of other work. The orchestrator makes them with `uv run tools/contract_commit.py --kind spec|scenarios --message "..."`, which stages only those paths and sets a one-shot marker so the fast gate still checks them. Agents never use `git commit --no-verify` or set `CUDGEL_CONTRACT_COMMIT` by hand.

`/tidy-branch` replays approved commits with `CUDGEL_TIDY_REWRITE=1`, which skips the fast hook only while a rebase is in progress. The full gate still decides whether the rewritten history is acceptable.

## Changelog

Every user-visible change adds one line under `## [Unreleased]` in `CHANGELOG.md`, in the same branch, under the right Keep a Changelog heading (`Added`, `Changed`, `Fixed`, `Removed`). Write for members and operators: one brief, plain, playful line in the chamber's voice, with no spec IDs, file names, ops, ADRs or internals. Chores, tests and refactors get no entry.

- Good: `- Lines can bend around a corner, and stay bent when the rooms move.`
- Bad: `- Added bends to line props (LINE-6, ADR 0047).`
- Good: `- A note no longer loses its last word when you close it mid-sentence.`
- Bad: `- fix: flush note-editor state on dialog close`

To release, use `/release`.

## Client dependencies

The lockfile is the source of truth: install only with `npm ci` (via `make client`). Never run `npm install <pkg>` or bump a version without the user's approval; adding or bumping a dependency is its own `chore(deps)` commit. `client/.npmrc` refuses releases younger than 7 days and install scripts.

## Code style

- Separate logical blocks with blank lines.
- Avoid spurious or trivial comments; code should be self-explanatory.
- If a block needs a comment, consider factoring it into a named function.
- Python: use type hints.
- TypeScript: strict; member-supplied text only through text bindings, never `{@html}`.
- Name code after the domain language in the spec's §TERM (chamber, board, seat, selection, member, obol, op, snapshot), in tests and product alike; don't invent synonyms such as `Actor`.

## Gherkin style

- Scenario titles are short one-line summaries of the behavior; avoid conjunctions and assertion words (`verify`, `assert`, `should`).
- IDs live in tags (`@OPS-8`), never titles. Each scenario has at least one ID tag and exactly one layer tag (`@http` or `@ui`).
- One distinct behavior per scenario.
- `Given` sets up state, `When` names the exact triggering action, `Then` states the expected outcome.
- Keep scenarios readable for someone who doesn't know the feature, and describe behavior, never implementation.
