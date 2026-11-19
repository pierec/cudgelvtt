---
name: change
description: Take one cudgelvtt change from an idea to a branch ready to merge, through the spec-writer, implementer, and reviewer subagents and the commit gate. Use whenever asked to add, change, or fix product behavior, or to resume such a change.
---

# Make a change

The argument is a free-text description of the change. You orchestrate and integrate; the subagents shape the contract, write the code, and judge it. Git, `acceptance.md`, and `spec/vtt-defects.md` hold the state, so a fresh session resumes by reading the branch's commits and picking up at the first step not done.

Pure chores (a refactor with no behavior change, docs, tooling, a dependency bump the user approved) do not need this skill: commit them directly after `make gate`.

An experiment handover from `/skill:experiment` is an input to this loop, not a contract. Start on a fresh branch and use the named prototype worktrees as evidence.

## 1. Branch

Start from an up-to-date `main` on `feat/<slug>` or `fix/<slug>`, in its own worktree if another session is working in the main checkout. Run `make hooks`. The tree must be clean, because the gate compares against `HEAD`.

## 2. Shape the contract

Dispatch the `spec-writer` agent with the description and anything the user already said about it. It asks questions with `contact_supervisor` (`interview_request`): put them to the user in your own words, keeping the options, pros and cons, and recommendation, then resume the same child with the answers (`subagent({ action: "resume", id, message })`, or `steer` if it is still running). Repeat until it returns a **Proposal**.

Show the proposal to the user. Relay any changes they want, the same way. When they approve it, resume the child to write it, and check its claim yourself: the new scenarios run, and fail for missing behavior.

## 3. Commit the contract

The user's approval of the proposal is the authorization for its protected files. Check `git diff -- spec/vtt-spec.md tests/features` against what they approved; stop and ask if it adds or weakens anything else. Then commit the pieces yourself, using the agent's suggested messages:

- `uv run tools/contract_commit.py --kind spec --message "doc: ..."` for `spec/vtt-spec.md`.
- `uv run tools/contract_commit.py --kind scenarios --message "test: ..."` for `tests/features/**`.

The helper stages only those paths and sets a one-shot marker so the fast gate still checks them; it leaves the index as it found it if the gate refuses. Never run `git commit --no-verify` or set `CUDGEL_CONTRACT_COMMIT` yourself.

Then commit the ADR (`doc:`), if any, and the steps (`test:`) with the normal hook. New scenarios are red, which the gate allows; it only refuses losing a scenario that passed.

## 4. Implement

Dispatch the `implementer` agent with the selector and the spec IDs. Say which model it runs under. Model choices live in `subagents.agentOverrides` in `.pi/settings.json`; agent files deliberately leave `model` unset so children inherit this session's model until you choose an override. Do not use pi-subagents' Claude Code adapters here. Prefer a stronger model when the change:

- sets a pattern later changes will copy
- crosses a package boundary or touches the persistence port
- touches a storage or wire format, or anything else that needs an ADR
- involves concurrency or ordering, such as SSE fan-out, the op sequence, or flushing

Large changes may be split into slices by `Rule` or by layer, each implemented, reviewed, and committed in turn.

## 5. Verify and review

Run the slice yourself with `make build && make test-bdd ARGS='-m "<selector>"'`. An agent's report is a claim until this confirms it.

Dispatch the `reviewer` agent with the output of `git diff`, the list of new files, the scenario text, and the IDs. Leave out the implementer's report, because independence is the point. It starts with fresh context by definition. Tell it not to run the full suite.

On `VERDICT: CHANGES`, resume the implementer child with the findings and repeat this step, at most twice. If a finding is wrong, record why in the commit message and move on.

## 6. Gate and commit

Check that no subagent test run is still alive (see below), then run `make gate`. On pass, commit the implementation as `feat:` or `fix:`, then the regenerated `acceptance.md` and any flake the gate logged as `doc: regenerate acceptance for <change>`. On a regression, treat it as a failed fix round.

## 7. Finish

Run `make gate FINAL=1`: every scenario green and no open entry in `spec/vtt-defects.md`. Stop there, whatever the result, and do not merge; the user does that. Report:

- the commits on the branch
- whether `FINAL=1` passed
- `Proposed` ADRs, which the user accepts before the merge
- parked entries awaiting triage

## Waiting and stray runs

A subagent can leave a pytest run behind, and it clashes with the gate over `out/bdd-results.json`. Before gating, list what is actually running by PID with `ps -o pid,etime,args`, and kill or wait for any leftover run.

Ordinary subagent runs wake this session natively: do not poll them or call `bg_wait`. A stray pytest is different: list it by PID with `ps -o pid,etime,args`, then wait on that PID (`while kill -0 <pid>; do sleep 5; done`) or kill it. Never loop on `pgrep -f "<pattern>"`: the pattern is in the loop's own command line, so it matches itself and never ends. When the user asks for status during a wait, first check that the wait still means something.

## When the change cannot pass

Park it rather than forcing it. Do this when the implementer reports a suspected defect in the new scenarios or the spec, or when a slice fails after two fix rounds. First undo the slice's uncommitted changes, after checking they contain nothing else worth keeping. Then add an entry to `spec/vtt-defects.md`, commit it with a `doc` message, and report. Never add `@wip`, skip the scenario, or edit it; a parked scenario stays red so the branch cannot pass `FINAL=1` without a human decision. A defect in the contract usually means going back to step 2 with the spec-writer.

If the working tree becomes unusable, or the gate fails for a reason unrelated to the change, stop and report it.
