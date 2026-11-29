# cudgelvtt

A self-hosted, single-binary shared board for theatre-of-the-mind RPGs. Join with a chamber id and obol; no accounts or roles. Clients POST ops, the server orders and persists them, and SSE broadcasts them.

## Layout

- `server/` — the Odin server. In `server/src/`, `main.odin` wires everything. `core/` is the transport-agnostic domain and owns the persistence port; `web/` (HTTP, SSE, JSON, pages) and `store/` (SQLite, images) depend on it, never the reverse.
- `client/` — the browser client: strict TypeScript, Svelte 5, Vite (ADR 0031). `src/domain/` is framework-free (no Svelte, no `document`/`window`), `src/render/` turns the model into the render list and paints it, `src/board/` and `src/state/` hold the Svelte widgets and runes store. `make build` bundles it into `out/client/`, which the binary embeds.
- `client/Makefile` and `server/Makefile` build and test each side; the root `Makefile` orchestrates them and owns the acceptance tooling. Both write into the root `out/`.
- `tests/features/` — **the executable spec.** One Gherkin file per spec section.
- `tests/steps/` — pytest-bdd step definitions and fixtures.
- `spec/vtt-spec.md` — intent, rationale, architecture (§ARCH), and the ID registry. `spec/vtt-testing.md` — test decisions and step conventions.
- `spec/adr/` — why a hard-to-reverse choice was made. `spec/vtt-defects.md` — work parked for a human decision.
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
| `uv run tools/spec.py <ID…>` | Print spec entries by ID or glob (`FRAME-*`); `--scenarios` adds their scenarios and status, `--conventions` the step conventions, `--failed` the last run's failures |
| `make check` / `make check-arch` | Type-check / verify package dependencies |
| `make gate` | Decide whether the tree may be committed: no scenario lost since `HEAD`, running the suite only when a changed path reaches it; `FULL=1` forces it |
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

## Sources of truth

Scenarios decide what the product does. The spec explains why and owns the IDs. If they disagree, one of them has a defect: stop and raise it, don't silently pick one.

**Protected without explicit user approval:** `tests/features/**` and `spec/vtt-spec.md`. Do not edit, weaken, skip, or delete a scenario to make progress, and do not add `@wip` to hide one. If a scenario looks wrong or unimplementable, park it in `spec/vtt-defects.md` with your reasoning and continue with other work; stop when nothing else can progress. Spec IDs are immutable; withdraw with a tombstone.

Step definitions in `tests/steps/` are ordinary code that may change, but a `Then` must really assert. Follow the step conventions in `spec/vtt-testing.md`.

## Development loop

v1's milestones are done. Work now arrives as small, independent changes, with no tracked backlog.

Every change, chores and docs included, is made in a linked worktree on its own branch off `main`: `git worktree add -b <type>/<slug> ../cudgelvtt-<slug> main`, where `<type>` is a commit type (`feat`, `fix`, `chore`, `doc`, `test`, `ci`). The main checkout stays on `main` and only receives merges. A guard (`tools/worktree_guard.py` for Claude, `.pi/extensions/agent-guard.ts` for pi) refuses agent edits to tracked files and commits in the main checkout or any worktree on `main`; git-ignored paths such as `out/` stay writable.

When the outcome is uncertain, especially for look and feel, `/experiment` runs first: throwaway worktrees, no spec or gate, ending in a handover prompt for `/change`. A prototype is evidence, never a contract; the proper change still defines behavior with scenarios.

1. Shape the contract with the user: ask, weigh the options, and agree on the spec statements and scenario titles before writing them.
2. Write the spec lines, the scenarios, and their step definitions. Confirm the new scenarios fail for the right reason: missing behavior, not harness noise. Once the user approves the proposal, the orchestrator checks the diff and commits the protected files with `uv run tools/contract_commit.py`.
3. Implement the smallest change that makes them pass. Use Odin unit tests and Vitest as inner loops for pure logic.
4. Run the scenarios, then their feature file. A scenario that passed earlier must still pass.
5. Have an independent reviewer check the diff: behavior really implemented, steps really asserting, no protected files touched, no architecture violations.
6. Run `make gate`, then commit. Before the branch merges, `make gate FINAL=1` must pass. The branch's last commit needs no separate `make gate`: commit it with the hook, run `FINAL=1` as its gate, then commit the `acceptance.md` that run regenerated. Land it with `uv run tools/land.py <branch>`, which re-gates if needed, fast-forwards `main`, and removes the worktree and branch.

Use subagents for shaping the contract, implementation, and independent review; the parent session orchestrates and integrates. `/change` is the operational form of this loop. Chores with no behavior change skip steps 1 and 2.

### The gate

`make gate` always runs the cheap tier: type checks, the Odin vet check, the architecture check, unit and tool tests, lockfile and signature checks, and step lint. It builds, runs the transport checks and runs the acceptance suite only when a path changed since `HEAD` can reach them; with `FINAL=1`, the paths changed since the merge-base with `main`. These cannot reach the suite: top-level docs other than `acceptance.md`, `.claude/`, `.pi/`, `.githooks/`, `doc/`, `spec/adr/`, `spec/vtt-testing.md`, `spec/vtt-defects.md`, and the tools named in `SUITE_FREE_FILES` in `tools/gate.py`. Every other path can, including `acceptance.md`, Makefiles, `VERSION` and the lockfiles. A path the list doesn't know counts as reaching the suite. A skipped suite leaves `acceptance.md` and `out/bdd-results.json` alone, and `FINAL=1` then requires the committed matrix to be all green. A new tool that neither the build, the suite nor the gate uses belongs in `SUITE_FREE_FILES`. Use `make gate FULL=1` to force a full run, for example after a toolchain or browser update.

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

To release, use `/release`, which follows these steps: on a `chore/release-X.Y.Z` branch, set `VERSION`; rename `[Unreleased]` to `[X.Y.Z] - YYYY-MM-DD`, open a fresh empty `[Unreleased]` above it, and update the link references; commit as `chore: release X.Y.Z`. Once it is merged, run `make tag` in the main checkout; then push the tag yourself with `git push origin vX.Y.Z`.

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
