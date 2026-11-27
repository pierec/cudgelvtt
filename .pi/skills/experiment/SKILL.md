---
name: experiment
description: Explore an uncertain cudgelvtt idea in throwaway isolated worktrees, optionally with parallel variants, and hand the chosen direction to /skill:change as a copy-pasteable prompt. Use before the spec-driven loop, especially for UI and look-and-feel work; deliberately skips spec statements, scenarios, commits, and the gate.
---

# Experiment

The argument is a free-text idea. You orchestrate; `experimenter` agents build throwaway variants. The point is to answer "does this feel right?" before paying for the spec-driven loop. The deliverable is a handover prompt for `/skill:change` plus worktrees the user can inspect.

Use this when the outcome is uncertain. If the behavior is already settled, use `/skill:change` instead. An experiment is not a shortcut round the contract: nothing written here becomes a scenario or a spec ID.

## 1. Frame the question

Read `CLAUDE.md`, `spec/vtt-visual-design.md`, and the code around the surface. With the user, settle:

- the question the prototype must answer and the surface it changes
- what must stay intact: existing behavior, architecture, performance, supported widths
- whether to build one variant or several in parallel

**The user decides on parallelism.** Offer it when the design space is genuinely open; otherwise suggest one variant. For parallel runs, propose two or three concrete directions that differ in approach, not words, with a short trade-off and a recommendation. Do not launch a parallel fanout without an explicit choice.

Never ask an experimenter to question the user; you do that yourself.

## 2. Isolate the work

Work off an up-to-date local `main` unless the user names another base. Check `git status --short`; require a clean source checkout and do not pull without asking. For each variant, create a sibling worktree on its own branch:

```sh
git worktree add -b experiment/<slug>[/<variant>] ../cudgelvtt-<slug>[-<variant>] <base>
```

One writer per worktree. Do not reuse an existing experiment branch or worktree without asking, and do not edit the main checkout except for the handover in step 5. Keep the worktrees after the experiment so the user can inspect them; never remove one without instruction.

## 3. Build the variant or variants

Give each `experimenter` child its absolute worktree path and a brief that names the goal, the exact direction it owns, the constraints from step 1, and the report it must return. Variants must differ by design decision.

For one variant, dispatch one child with `subagent({ agent: "experimenter", task, cwd })`. For several, use `subagent({ workflow: "parallel", args: { tasks: [...] } })` with one task per worktree. Leave `model` unset so `subagents.agentOverrides` decides; without an override a child inherits this session's model. Tell the user which model the children run under, and do not use pi-subagents' Claude Code adapters here. Ordinary child runs wake this session natively: do not poll them or call `bg_wait`.

## 4. Judge the result

An agent's report is a claim. For each worktree, inspect `git status --short` and `git diff --stat`, and check that no protected file, dependency, or stray commit appeared. For UI work, open the screenshots with `read` and compare them yourself; the experimenter writes them under its worktree's `out/shots/<variant>/`. Ask the user which direction to carry forward, or which pieces to combine. Do not choose for them.

If the user rejects every direction, report what was learned and stop; there is no handover prompt.

## 5. Hand over

Write a copy-pasteable prompt to `out/experiment/<slug>/handover.md` in the main checkout (`out/` is git-ignored, so the worktree guard allows it) and repeat it in your final message. It starts with `/skill:change ` and contains:

- a one-line goal, followed by the user-visible behavior the proper change should specify
- the chosen direction, why it won, and which alternatives to drop, with their reasons
- each source worktree path and branch, and the command to see its diff (`git -C <path> diff`) and screenshots
- the files and seams worth reusing, and the approaches to avoid
- UX details, edge cases, and architecture or ADR constraints discovered while prototyping
- validation already run, known gaps, and open questions for the `spec-writer`
- an explicit note that the prototype is uncommitted evidence, not a contract, and that `/skill:change` starts on a fresh branch

Do not commit, write spec statements or scenarios, add ADRs, touch `acceptance.md`, or run `make gate` or `make test-bdd`. Check for stray servers or pytest processes by PID (`ps -o pid,etime,args`) before finishing; wait for or kill anything a child left running. Tell the user they can discard the worktrees once the handover has been used.
