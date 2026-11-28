---
name: change
description: Take one cudgelvtt change from an idea to a branch ready to merge, through the spec-writer, implementer, and reviewer subagents and the commit gate. Use whenever asked to add, change, or fix product behavior, or to resume such a change.
---

# Make a change

The argument is a free-text description of the change. You orchestrate and integrate; the subagents shape the contract, write the code, and judge it. Git, `acceptance.md`, and `spec/vtt-defects.md` hold the state, so a fresh session resumes by reading the branch's commits and picking up at the first step not done.

Pure chores (a refactor with no behavior change, docs, tooling, a dependency bump the user approved) do not need this skill: commit them on a `chore/<slug>`, `doc/<slug>`, or `ci/<slug>` branch in its own worktree, as in §1. Run `make gate` before each commit but the last, and `make gate FINAL=1` after the last. For docs, skills and the other paths the suite never reaches, the gate skips the suite and takes about a minute (CLAUDE.md, The gate).

An experiment handover from `/experiment` is an input to this loop, not a contract. Start on a fresh branch and use the named prototype worktrees as evidence.

## 1. Branch

Every change gets its own linked worktree; never work in the main checkout, which stays on `main`. From an up-to-date `main`, create it with `git worktree add -b feat/<slug> ../cudgelvtt-<slug> main` (or `fix/<slug>`). Run `make hooks` once per clone. The tree must be clean, because the gate compares against `HEAD`.

Bash `cd` does not persist outside the project directory, so begin every command with an absolute `cd` to the worktree, and give every agent you dispatch its absolute worktree path in the prompt.

## 2. Shape the contract

Dispatch the `spec-writer` agent on `opus` with the description and anything the user already said about it. It returns **Questions**: put them to the user with AskUserQuestion, keeping its options, pros and cons, and recommendation, and send the answers back with SendMessage to the same agent. Expect challenge, not just clarification: relay objections and recommendations faithfully, including a recommendation to change or drop the request, and do not answer the agent's questions for it. Keep the same agent across rounds. Repeat until it returns a **Proposal**.

Show the proposal to the user. Relay any changes they want, the same way. When they approve it, tell the agent to write it, and check its claim yourself: the new scenarios run, and fail for missing behavior.

## 3. Commit the contract

The user's approval of the proposal is the authorization for its protected files. Check `git diff -- spec/vtt-spec.md tests/features` against what they approved; stop and ask if it adds or weakens anything else. Then commit the pieces yourself, using the agent's suggested messages:

- `uv run tools/contract_commit.py --kind spec --message "doc: ..."` for `spec/vtt-spec.md`.
- `uv run tools/contract_commit.py --kind scenarios --message "test: ..."` for `tests/features/**`.

The helper stages only those paths and sets a one-shot marker so the fast gate still checks them; it leaves the index as it found it if the gate refuses. Never run `git commit --no-verify` or set `CUDGEL_CONTRACT_COMMIT` yourself.

Then commit the ADR (`doc:`), if any, and the steps (`test:`) with the normal hook. New scenarios are red, which the gate allows; it only refuses losing a scenario that passed.

## 4. Implement

Dispatch the `implementer` agent with the selector and the spec IDs. Name the model on every dispatch and state the choice to the user. `fable` is for this orchestrating session only. The default is `sonnet`, for changes that add more of an established pattern. Use `haiku` for mechanical chores that need no design judgment. Use `opus` when the change:

- sets a pattern later changes will copy
- crosses a package boundary or touches the persistence port
- touches a storage or wire format, or anything else that needs an ADR
- involves concurrency or ordering, such as SSE fan-out, the op sequence, or flushing
- is a retry after `sonnet` used up its fix rounds on Odin mistakes rather than a spec problem

Large changes may be split into slices by `Rule` or by layer, each implemented, reviewed, and committed in turn.

## 5. Verify and review

Run the slice yourself with `make build && make test-bdd ARGS='-m "<selector>"'`. An agent's report is a claim until this confirms it.

Dispatch the `reviewer` agent on `opus` with the output of `git diff`, the list of new files, the scenario text, and the IDs. Leave out the implementer's report, because independence is the point. Tell it not to run the full suite, and to check that a change visible to members or operators has its `CHANGELOG.md` entry under `## [Unreleased]`, written for them rather than about internals.

On `VERDICT: CHANGES`, send the findings to the implementer and repeat this step, at most twice. If a finding is wrong, record why in the commit message and move on.

## 6. Gate and commit

If the change is visible to members or operators, add its one-line entry under `## [Unreleased]` in `CHANGELOG.md` (see CLAUDE.md, Changelog) and commit it with the implementation.

Check that no subagent test run is still alive (see below). If more slices follow, run `make gate`; on pass, commit the slice as `feat:` or `fix:`, then the regenerated `acceptance.md` and any flake the gate logged as `doc: regenerate acceptance for <slice>`. The last slice needs no separate `make gate`: commit it with the normal hook, and let §7's `FINAL=1` gate it. On a regression in either gate, treat it as a failed fix round; once the slice is committed, the round ends in a `fix:` commit for `/tidy-branch` to fold.

## 7. Finish

Check for stray runs again, then run `make gate FINAL=1`: no scenario lost since `HEAD`, every scenario green, and no open entry in `spec/vtt-defects.md`. Unless it found a regression, commit the `acceptance.md` it regenerated and any flake it logged as `doc: regenerate acceptance for <change>`. Stop there, whatever the result, and do not merge; the user does that. Report:

- the commits on the branch
- whether `FINAL=1` passed
- `Proposed` ADRs, which the user accepts before the merge
- parked entries awaiting triage

## Waiting and stray runs

A subagent can leave a pytest run behind, and it clashes with the gate over `out/bdd-results.json`. Before gating, list what is actually running by PID with `ps -o pid,etime,args`, and kill or wait for any leftover run.

Wait on a specific PID (`while kill -0 <pid>; do sleep 5; done`) or use Monitor with an explicit condition. Never loop on `pgrep -f "<pattern>"`: the pattern is in the loop's own command line, so it matches itself and never ends. When the user asks for status during a wait, first check that the wait still means something.

## When the change cannot pass

Park it rather than forcing it. Do this when the implementer reports a suspected defect in the new scenarios or the spec, or when a slice fails after two fix rounds. First undo the slice's uncommitted changes, after checking they contain nothing else worth keeping. Then add an entry to `spec/vtt-defects.md`, commit it with a `doc` message, and report. Never add `@wip`, skip the scenario, or edit it; a parked scenario stays red so the branch cannot pass `FINAL=1` without a human decision. A defect in the contract usually means going back to step 2 with the spec-writer.

If the working tree becomes unusable, or the gate fails for a reason unrelated to the change, stop and report it.
