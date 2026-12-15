---
name: change
description: Take one cudgelvtt change from an idea to a branch ready to merge, through the spec-writer, implementer, and reviewer subagents and the commit gate. Use whenever asked to add, change, or fix product behavior, or to resume such a change.
---

# Make a change

The argument is a free-text description of the change. You orchestrate and integrate; the subagents shape the contract, write the code, and judge it. Git, `acceptance.md`, and `spec/vtt-defects.md` hold the state, so a fresh session resumes by reading the branch's commits and picking up at the first step not done.

Pure chores (a refactor with no behavior change, docs, tooling, a dependency bump the user approved) do not need this skill: commit them on a `chore/<slug>`, `doc/<slug>`, or `ci/<slug>` branch in its own worktree, as in §1. Run `make gate` before each commit but the last, and `make gate FINAL=1` after the last; land them as in §7. For docs, skills and the other paths the suite never reaches, the gate skips the suite and the type checks and unit tests, and takes seconds (CLAUDE.md, The gate).

An experiment handover from `/experiment` is an input to this loop, not a contract. Start on a fresh branch and use the named prototype worktrees as evidence.

## 1. Branch

Every change gets its own linked worktree; never work in the main checkout, which stays on `main`. From an up-to-date `main`, create it with `git worktree add -b feat/<slug> ../cudgelvtt-<slug> main` (or `fix/<slug>`). Run `make hooks` once per clone. The tree must be clean, because the gate compares against `HEAD`.

Bash `cd` does not persist outside the project directory, so begin every command with an absolute `cd` to the worktree, and give every agent you dispatch its absolute worktree path in the prompt.

## 2. Shape the contract

Dispatch the `spec-writer` agent, with its model and effort chosen as in Models and effort, with the description and anything the user already said about it. It returns **Questions**: show its **Today:** baseline as text, then put the questions to the user with AskUserQuestion, keeping its options, pros and cons, and recommendation, and send the answers back with SendMessage to the same agent, with any correction the user made to the baseline. Expect challenge, not just clarification: relay objections and recommendations faithfully, including a recommendation to change or drop the request, and do not answer the agent's questions for it. Keep the same agent across rounds. Repeat until it returns a **Proposal**.

Show the proposal to the user. Relay any changes they want, the same way. When they approve it, tell the agent to write it, and check its claim yourself: the new scenarios run, and fail for missing behavior.

## 3. Commit the contract

The user's approval of the proposal is the authorization for its protected files. Check `git diff -- spec/vtt-spec.md spec/vtt-decisions.md tests/features` against what they approved; stop and ask if it adds or weakens anything else. Check that the spec message's `Decisions:` body matches the answers the user gave. Then commit the pieces yourself, using the agent's suggested messages:

- `uv run tools/contract_commit.py --kind spec --message "doc: ..."` for `spec/vtt-spec.md` and `spec/vtt-decisions.md`.
- `uv run tools/contract_commit.py --kind scenarios --message "test: ..."` for `tests/features/**`.

The helper stages only those paths and sets a one-shot marker so the fast gate still checks them; it leaves the index as it found it if the gate refuses. Never run `git commit --no-verify` or set `CUDGEL_CONTRACT_COMMIT` yourself.

Then commit the ADR (`doc:`), if any, and the steps (`test:`) with the normal hook. New scenarios are red, which the gate allows; it only refuses losing a scenario that passed.

Then check that the contract stands on its own. Dispatch a fresh `general-purpose` agent that has not seen the conversation, with its model and effort chosen as in Models and effort. Give it the absolute worktree path, the selector, the IDs, and the `Decisions:` body of the spec commit, and ask two things: which decision no spec statement or scenario pins down, and where a builder reading only the spec, scenarios, and steps would have to guess. Tell it to edit nothing and report at most five findings. Take a real gap back to the spec-writer as in §2; a fix that changes what the user approved goes back to them, then into its own contract commit. Otherwise go on.

## 4. Implement

Dispatch the `implementer` agent with the selector and the spec IDs, with its model and effort chosen as in Models and effort.

Large changes may be split into slices by `Rule` or by layer, each implemented, reviewed, and committed in turn.

## 5. Verify and review

Run the slice yourself with `make build && make test-bdd ARGS='-m "<selector>"'`. An agent's report is a claim until this confirms it.

Write `git diff` (new files included, e.g. with `git add -N` first) to a file in the scratchpad and dispatch the `reviewer` agent, with its model and effort chosen as in Models and effort, with its path, the scenario selector, and the IDs; do not paste the diff into the prompt. Leave out the implementer's report, because independence is the point. Tell it not to run the full suite, and to check that a change visible to members or operators has its `CHANGELOG.md` entry under `## [Unreleased]`, written for them rather than about internals.

On `VERDICT: CHANGES`, send the findings to the implementer and repeat this step, at most twice. If a finding is wrong, record why in the commit message and move on.

## 6. Gate and commit

If the change is visible to members or operators, add its one-line entry under `## [Unreleased]` in `CHANGELOG.md` (see CLAUDE.md, Changelog) and commit it with the implementation.

If more slices follow, run `make gate`; on pass, commit the slice as `feat:` or `fix:`, then the regenerated `acceptance.md` and any flake the gate logged as `doc: regenerate acceptance for <slice>`. The last slice needs no separate `make gate`: commit it with the normal hook, and let §7's `FINAL=1` gate it. On a regression in either gate, treat it as a failed fix round; once the slice is committed, the round ends in a `fix:` commit for `/tidy-branch` to fold.

## 7. Finish

Run `make gate FINAL=1`: no scenario lost since `HEAD`, every scenario green, and no open entry in `spec/vtt-defects.md`. Unless it found a regression, commit the `acceptance.md` it regenerated and any flake it logged as `doc: regenerate acceptance for <change>`. Then report:

- the commits on the branch
- whether `FINAL=1` passed
- `Proposed` ADRs, which the user accepts before the merge
- parked entries awaiting triage
- backlog lines added on the branch

End the report with a tour of the changed code, taken from the branch's diff against its merge-base with `main`, contract commits included:

- Walk it in reading order — wiring and entry points first, then the logic they call, then the steps and scenarios that pin the behavior — not in commit or alphabetical order.
- At each stop, name the file (with line numbers where they help a reader jump there) and say what changed and why, tied to the spec IDs and scenarios it serves. Quote a short relevant snippet only where the code itself carries the idea — a new signature, a branch, an invariant — and skip renames, formatting, and boilerplate.
- Call out the seams a reader must not break: a new call across a package boundary, an op, wire, or storage touchpoint, an ordering or concurrency point.
- Add one small diagram only when the change moves data or control in a way a list cannot show plainly, such as a client to server to store flow or a before-and-after shape; a `mermaid` flowchart or sequence diagram is enough. Omit it rather than decorate when the stops already explain the change.
- Scale it to the change: a one-file fix gets a few lines, a mechanical rename a file list, a docs or tooling chore a line per file on what it now says or does. Never pad a small change to look large.

If `FINAL=1` passed and no ADR is still `Proposed`, ask the user whether to land the branch now; otherwise stop. On yes, run `uv run tools/land.py <branch>` from any checkout: it rebases onto `main` and re-runs `make gate FINAL=1` unless that gate already passed on this exact tree, fast-forwards `main`, then removes the worktree and deletes the branch. If it stops on a rebase conflict or a failed gate, report that and do not land by hand. Never push.

## Waiting

Acceptance runs in one worktree hold a lock (`out/.bdd.lock`), and the gate holds it throughout, so a second run waits instead of clashing; you need not hunt for stray runs before gating. Start a long run such as `make gate` with `run_in_background` and wait for its notification; do not poll it with `sleep` or Monitor. When the user asks for status during a wait, first check that the wait still means something.

## Models and effort

Choose a model and a reasoning effort for every dispatch, pass both to the Agent tool, and tell the user the choice in one line with its reason. `fable` is for this orchestrating session only.

A change is **risky** when it:

- sets a pattern later changes will copy
- crosses a package boundary or touches the persistence port
- touches a storage or wire format, or anything else that needs an ADR
- involves concurrency or ordering, such as SSE fan-out, the op sequence, or flushing

The `spec-writer` runs on `opus` at `high`, or `xhigh` when the change is risky.

The `implementer` runs on:

- `haiku` at `low` for mechanical chores that need no design judgment, such as a rename.
- `sonnet` at `medium` when the slice closely copies an established pattern, such as one more prop of an existing kind.
- `sonnet` at `high` for the other ordinary slices. This is the default.
- `opus` at `high` when the change is risky, or as the retry after `sonnet` used up its fix rounds on Odin mistakes rather than a spec problem.
- `opus` at `xhigh` when two or more of the risks hold, or as the retry after `opus` at `high` failed on reasoning rather than on a spec problem.

The contract check in §3 runs on `sonnet` at `medium`.

The `reviewer` runs on `opus` at `high`, or `xhigh` when the change is risky. Never lower its effort below the implementer's.

Never use `max`. If `xhigh` is not enough, the slice is too large: split it.

## When the change cannot pass

Park it rather than forcing it. Do this when the implementer reports a suspected defect in the new scenarios or the spec, or when a slice fails after two fix rounds. First undo the slice's uncommitted changes, after checking they contain nothing else worth keeping. Then add an entry to `spec/vtt-defects.md`, commit it with a `doc` message, and report. Never add `@wip`, skip the scenario, or edit it; a parked scenario stays red so the branch cannot pass `FINAL=1` without a human decision. A defect in the contract usually means going back to step 2 with the spec-writer.

Work that is merely noticed, such as a refactoring follow-up or a bug beside the one in hand, is not parked: add one line to `spec/vtt-backlog.md`, which the gate ignores, commit it with a `doc` message, and carry on.

If the working tree becomes unusable, or the gate fails for a reason unrelated to the change, stop and report it.
