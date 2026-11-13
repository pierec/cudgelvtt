---
name: milestone
description: Drive one cudgelvtt milestone (M1-M4, M6) to green through implementer and reviewer subagents, the commit gate, and the parked queue. Use whenever asked to run, continue, or resume a milestone or to work through failing acceptance scenarios.
---

# Run a milestone

The argument is the milestone, such as `M2`. Selectors are in `spec/vtt-plan.md`. M0 is a spike and does not use this skill.

You orchestrate and integrate; the subagents write and judge the code. Git, `acceptance.md`, and `spec/vtt-defects.md` hold all the state, so a fresh session resumes by starting at step 1.

## Before starting

Work on a branch, never on `main`; if you are on `main`, create `milestone/<Mn>`. Run `make hooks`. The tree must be clean, because the gate compares against `HEAD`.

## Loop

1. **Find the remaining work.** `uv run tools/spec_coverage.py --todo` lists the IDs that are not green, and the `## Scenarios` table in `acceptance.md` shows each scenario's status. Keep the IDs whose scenarios fall in this milestone's selector and have no open entry in `spec/vtt-defects.md`. Follow the plan's order: for M1, `conf`, then `cham`, then `api`.

2. **Pick a slice.** Take the IDs of one `Rule` from one feature file, or a small related group; split `room` by `Rule`. A slice should be reviewable in one sitting. Rules have no tags of their own, so select by ID tags combined with the layer, such as `(CONF-2 or CONF-2b) and http`.

3. **Implement.** Dispatch the `implementer` agent with the selector and the spec IDs. Name the model on every dispatch and state the choice to the user. `fable` is for this orchestrating session only; never dispatch a subagent on it. The default is `sonnet`, for slices that add more of an established pattern. Use `haiku` for mechanical chores that need no design judgment, such as a rename, moving declarations, or collecting command output. Use `opus` when the slice:
   - sets a pattern later slices will copy, such as the server skeleton or the first route or handler shape
   - crosses a package boundary or defines the persistence port
   - touches a storage or wire format, or anything else that would need an ADR
   - involves concurrency or ordering, such as SSE fan-out, the op sequence, or flushing
   - is a retry after `sonnet` used up its fix rounds on Odin mistakes rather than a spec problem; retry once on `opus` before parking

   The `reviewer` stays on `opus`.

4. **Verify it yourself.** Run the slice with `make build && make test-bdd ARGS='-m "<selector>"'`. Agents can be wrong about their own results, so the report is a claim until this confirms it.

5. **Review.** Dispatch the `reviewer` agent with the output of `git diff`, the list of new files, the scenario text, and the IDs. Leave out the implementer's report, because independence is the point of this step. Tell it not to run the full suite.

6. **Fix.** On `VERDICT: CHANGES`, send the findings to the implementer and repeat steps 4 and 5, at most twice. If a finding is wrong, record why in the commit message and move on.

7. **Gate and commit.** Check that no subagent test run is still alive (see below), then run `make gate MILESTONE=<Mn>`. On pass, commit the slice, the regenerated `acceptance.md`, and any flake the gate logged in `spec/vtt-defects.md`, using a `feat` or `fix` message, one logical change per commit. On a regression, treat it as a failed attempt at this slice.

8. **Continue** with the next slice.

## Waiting and stray runs

A subagent can leave a pytest run behind, and it clashes with the gate over `out/bdd-results.json`. Before gating, list what is actually running by PID with `ps -o pid,etime,args`, and kill or wait for any leftover run.

Wait on a specific PID (`while kill -0 <pid>; do sleep 5; done`) or use Monitor with an explicit condition. Never loop on `pgrep -f "<pattern>"`: the pattern is in the loop's own command line, so it matches itself and never ends. If nothing relevant is running, run the next step directly. When the user asks for status during a wait, first check that the wait still means something.

## When a slice cannot pass

Park it rather than stopping the milestone. Do this when the implementer reports a suspected defect, or when a slice fails after two fix rounds. First undo the slice's uncommitted changes, after checking they contain nothing else worth keeping. Then add an entry to `spec/vtt-defects.md`, commit it with a `doc` message, and continue. Never add `@wip`, skip the scenario, or edit it; a parked scenario stays red on purpose so that the milestone cannot be declared done without a human decision.

If the working tree becomes unusable, or the gate fails for a reason unrelated to the slice, stop and report it.

## Finishing

When no unparked work remains, run `make gate MILESTONE=<Mn> FINAL=1` and stop there, whatever the result. Do not start the next milestone. Report:

- scenarios passing out of the milestone's total, and whether `FINAL=1` passed
- the commits made
- parked entries awaiting triage
- `Proposed` ADRs awaiting acceptance
- any physical gate in `spec/vtt-plan.md` that a person still has to run
