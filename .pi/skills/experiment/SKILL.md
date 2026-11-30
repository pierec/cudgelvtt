---
name: experiment
description: Grill an uncertain cudgelvtt idea, then explore it in throwaway isolated worktrees, optionally with parallel variants, and hand the chosen direction to /skill:change as a copy-pasteable prompt. Use before the spec-driven loop, especially for UI and look-and-feel work; deliberately skips spec statements, scenarios, commits, and the gate.
---

# Experiment

The argument is a free-text idea. You orchestrate; `experimenter` agents build throwaway variants. The point is to answer "does this feel right?" before paying for the spec-driven loop. The deliverable is a handover prompt for `/skill:change` plus worktrees the user can inspect.

Use this when the outcome is uncertain. If the behavior is already settled, use `/skill:change` instead. An experiment is not a shortcut round the contract: nothing written here becomes a scenario or a spec ID.

## 1. Grill the idea

Read `CLAUDE.md`, `spec/vtt-visual-design.md`, the spec entries and scenarios around the surface (`uv run tools/spec.py <IDs or globs> --scenarios`), and the code that implements it today. Treat the idea as a claim to test, not a brief to build: a prototype costs real time, and it tends to win the user over just by existing. Facts are yours to find; decisions are the user's.

Attack the idea before putting questions to the user:

- What problem does it solve, for whom, and what says members hit it: a playtest, a defect, a complaint? Say so when nothing does.
- Does an existing feature, setting, or small tweak already meet the need?
- Which spec statement, scenario, §ARCH principle, or rule of the visual design does it fight?
- Is the outcome really uncertain? If words can settle it, send it to `/skill:change`. If nothing a prototype shows could change the user's mind, there is nothing to learn.
- What is the strongest case against doing it at all?

Then grill in rounds. Open with **Today:**, a few sentences on how the affected behavior works now, citing IDs and files, so the user can correct a wrong baseline. Then ask at most four numbered questions, each naming a decision, with 2 to 4 options, their pros and cons, and your recommendation, worded so "yes" accepts it. Recommend shrinking or dropping the idea when that is the honest answer, and challenge an answer that contradicts the spec, the code, or an earlier answer, with the evidence. Defer a question that depends on another open one to the next round. Stop when these are settled:

- the question the prototype must answer and the surface it changes
- the verdict criteria: what the user must see to carry the idea forward, and what would kill it, written down before anything is built
- what must stay intact: existing behavior, architecture, performance, supported widths
- whether to build one variant or several in parallel

A question the `spec-writer` routed here from `/skill:change` arrives already grilled: confirm the question and the verdict criteria, and skip the attack.

**The user decides on parallelism.** Offer it when the design space is genuinely open; otherwise suggest one variant. For parallel runs, propose two or three concrete directions that differ in approach, not words, with a short trade-off and a recommendation. When the idea's value is in doubt, make one direction the smallest change that could meet the need, so the full idea has to beat it. Do not launch a parallel fanout without an explicit choice.

Never ask an experimenter to question the user; you do that yourself.

## 2. Isolate the work

Work off an up-to-date local `main` unless the user names another base. Check `git status --short`; require a clean source checkout and do not pull without asking. For each variant, create a sibling worktree on its own branch:

```sh
git worktree add -b experiment/<slug>[/<variant>] ../cudgelvtt-<slug>[-<variant>] <base>
```

One writer per worktree. Do not reuse an existing experiment branch or worktree without asking, and do not edit the main checkout except for the handover in step 5. Keep the worktrees after the experiment so the user can inspect them; never remove one without instruction.

## 3. Build the variant or variants

Give each `experimenter` child its absolute worktree path and a brief that names the goal, the exact direction it owns, the constraints and verdict criteria from step 1, and the report it must return. Variants must differ by design decision.

For one variant, dispatch one child with `subagent({ agent: "experimenter", task, cwd })`. For several, use `subagent({ workflow: "parallel", args: { tasks: [...] } })` with one task per worktree. Leave `model` unset so `subagents.agentOverrides` decides; without an override a child inherits this session's model. Tell the user which model the children run under, and do not use pi-subagents' Claude Code adapters here. Ordinary child runs wake this session natively: do not poll them or call `bg_wait`.

## 4. Judge the result

An agent's report is a claim. For each worktree, inspect `git status --short` and `git diff --stat`, and check that no protected file, dependency, or stray commit appeared. For UI work, open the screenshots with `read` and compare them yourself; the experimenter writes them under its worktree's `out/shots/<variant>/`. Then judge each variant against the verdict criteria yourself, before asking the user. Each experimenter grades its own work, so look for what its report leaves out: what meets the criteria, what falls short, and what a member would trip over, citing the screenshots or the diff. Do not grade on a curve: if no variant meets the criteria, say so, even though one looks best. Recommend one direction, a combination, or dropping the idea, with your reasons, and ask the user which to carry forward. The decision is theirs.

If the user rejects every direction, report what was learned and stop; there is no handover prompt.

## 5. Hand over

Write a copy-pasteable prompt to `out/experiment/<slug>/handover.md` in the main checkout (`out/` is git-ignored, so the worktree guard allows it) and repeat it in your final message. It starts with `/skill:change ` and contains:

- a one-line goal, followed by the user-visible behavior the proper change should specify
- the chosen direction, why it won, and which alternatives to drop, with their reasons
- the verdict criteria and how the chosen direction met them
- **Decisions:**, one line per question settled in step 1 or step 4 in the form `- Q: <question> → A: <answer>`, marking each answer that overrode your recommendation
- the objections still standing, so the `spec-writer` starts from them instead of rediscovering them
- each source worktree path and branch, and the command to see its diff (`git -C <path> diff`) and screenshots
- the files and seams worth reusing, and the approaches to avoid
- UX details, edge cases, and architecture or ADR constraints discovered while prototyping
- validation already run, known gaps, and open questions for the `spec-writer`
- an explicit note that the prototype is uncommitted evidence, not a contract, and that `/skill:change` starts on a fresh branch

Do not commit, write spec statements or scenarios, add ADRs, touch `acceptance.md`, or run `make gate` or `make test-bdd`. Check for stray servers by PID (`ps -o pid,etime,args`) before finishing, and stop any a child left running. Tell the user they can discard the worktrees once the handover has been used.
