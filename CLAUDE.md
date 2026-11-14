# cudgelvtt

A self-hosted, single-binary shared board for theatre-of-the-mind RPGs. Join with a chamber id and obol; no accounts or roles. Clients POST ops, the server orders and persists them, and SSE broadcasts them.

## Layout

- `server/` — the Odin server. In `server/src/`, `main.odin` wires everything. `core/` is the transport-agnostic domain and owns the persistence port; `web/` (HTTP, SSE, JSON, pages) and `store/` (SQLite, images) depend on it, never the reverse.
- `client/` — the browser client: strict TypeScript, Svelte 5, Vite (ADR 0031). `src/domain/` is framework-free (no Svelte, no `document`/`window`), `src/render/` turns the model into the render list and paints it, `src/board/` and `src/state/` hold the Svelte widgets and runes store. `make build` bundles it into `out/client/`, which the binary embeds.
- `client/Makefile` and `server/Makefile` build and test each side; the root `Makefile` orchestrates them and owns the acceptance tooling. Both write into the root `out/`.
- `tests/features/` — **the executable spec.** One Gherkin file per spec section.
- `tests/steps/` — pytest-bdd step definitions and fixtures.
- `spec/vtt-spec.md` — intent, rationale, and the ID registry.
- `spec/vtt-plan.md` — architecture and milestones. `spec/vtt-testing.md` — test decisions and step conventions.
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
| `make check` / `make check-arch` | Type-check / verify package dependencies |
| `make gate MILESTONE=M2` | Decide whether the tree may be committed; `FINAL=1` also requires the milestone fully green |
| `make hooks` | Install the pre-commit guard (once per clone) |
| `/milestone M2` | Run a milestone through the agents, the gate, and the parked queue |

## Sources of truth

Scenarios decide what the product does. The spec explains why and owns the IDs. If they disagree, one of them has a defect: stop and raise it, don't silently pick one.

**Protected without explicit user approval:** `tests/features/**` and `spec/vtt-spec.md`. Do not edit, weaken, skip, or delete a scenario to make progress, and do not add `@wip` to hide one. If a scenario looks wrong or unimplementable, park it in `spec/vtt-defects.md` with your reasoning and continue with other work; stop when nothing else can progress. Spec IDs are immutable; withdraw with a tombstone.

Step definitions in `tests/steps/` are ordinary code that may change, but a `Then` must really assert. Follow the step conventions in `spec/vtt-testing.md`.

## Development loop

Work milestone by milestone, in the order and using the selectors in `spec/vtt-plan.md`. M0 is a spike and is not BDD-driven.

1. Pick the next failing scenario in the current milestone, or a small related group.
2. Confirm it fails for the right reason: missing behavior, not harness noise. Step definitions already exist, so change one only for a genuine harness bug.
3. Implement the smallest change that makes it pass. Use Odin unit tests as an inner loop for pure logic.
4. Run the scenario, then its feature file, then everything in the milestone. A scenario that passed earlier must still pass.
5. Have an independent reviewer check the diff: behavior really implemented, steps really asserting, no protected files touched, no architecture violations.
6. Run `make gate MILESTONE=<current>`, then commit.

Use subagents for implementation and independent review; the parent session orchestrates and integrates. `/milestone` is the operational form of this loop. A milestone is done when `make gate MILESTONE=<current> FINAL=1` passes.

## Architectural decisions

Write a one-page record in `spec/adr/`, from `0000-template.md`, when an M0 gate resolves, a dependency is chosen, the package dependency rule or a storage or wire format changes, or the implementation deviates from the plan. Agents write `Proposed` and continue if the choice is reversible; the user accepts at the milestone gate. Accepted records are immutable, so a change of mind is a new record that supersedes the old one.

## Commits

Conventional commits, with types narrowed to `feat`, `fix`, `test`, `doc`, `chore`, `ci`. Commit each logical piece once its tests pass, before moving on. One logical change per commit; never bundle unrelated edits such as feature files and docs. Do not add a `Co-Authored-By: Claude` line to commit messages.

## Client dependencies

The lockfile is the source of truth: install only with `npm ci` (via `make client`). Never run `npm install <pkg>` or bump a version without the user's approval; adding or bumping a dependency is its own `chore(deps)` commit. `client/.npmrc` refuses releases younger than 7 days and install scripts.

## Code style

- Separate logical blocks with blank lines.
- Avoid spurious or trivial comments; code should be self-explanatory.
- If a block needs a comment, consider factoring it into a named function.
- Python: use type hints.
- TypeScript: strict; member-supplied text only through text bindings, never `{@html}`.
- Name code after the domain language in the spec's §TERM (chamber, member, obol, op, snapshot), in tests and product alike; don't invent synonyms such as `Board` or `Actor`.

## Gherkin style

- Scenario titles are short one-line summaries of the behavior; avoid conjunctions and assertion words (`verify`, `assert`, `should`).
- IDs live in tags (`@OPS-8`), never titles. Each scenario has at least one ID tag and exactly one layer tag (`@http` or `@ui`).
- One distinct behavior per scenario.
- `Given` sets up state, `When` names the exact triggering action, `Then` states the expected outcome.
- Keep scenarios readable for someone who doesn't know the feature, and describe behavior, never implementation.
