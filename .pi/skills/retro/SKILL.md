---
name: retro
description: Run a retrospective on how cudgelvtt's agent factory has worked over recent Claude Code and pi sessions, and propose ranked, evidenced changes to its skills, agents, CLAUDE.md, memory, gate and tools. Use when asked for a retro, or to review how the agents have been working in this repository.
---

# Retro

The optional argument is a session count (default 30) or `since:YYYY-MM-DD`. A retro only proposes changes. The report stays in the terminal; nothing is written to the repository. Each proposal the user accepts later becomes its own branch: a chore or doc branch for the factory, or `/skill:change` when it alters product behavior.

## 1. Digest the sessions

Never read a raw transcript whole: they run from 0.5 to 3 MB each. Shrink them first:

```sh
uv run tools/retro_digest.py --out <scratchpad>/retro --last 30        # or --since YYYY-MM-DD
```

It reads Claude Code sessions (`~/.claude/projects/<repo>*`) and pi sessions (`~/.pi/agent/sessions/--<repo>*--`) from the main checkout and every worktree. Each subagent's run is grouped under its parent session. It skips sessions with fewer than three user turns, as well as retro sessions. It prints one index line per session and writes a digest for each one, containing:

- the user's turns;
- interruptions and API errors;
- failed tool calls with an excerpt of the error;
- results of 20 KB or more;
- calls repeated three or more times;
- gate, build and land runs;
- per-subagent totals with their failures;
- the last assistant message.

Each digest names its transcript. Open a transcript only to confirm a specific finding, and then only a narrow span of it: `grep -n` for a timestamp or a phrase, then `sed -n`.

## 2. Analyse in batches

Split the digests into batches of about eight sessions. Dispatch them in parallel with `subagent({ workflow: "parallel", args: { tasks: [...] } })`, one `delegate` task per batch. Leave `model` unset, and tell each child to stay read-only. Ordinary child runs wake this session natively, so do not poll them. Give each agent:

- its digest paths and the categories in section 3;
- this instruction: every candidate finding carries evidence, meaning the session id, a timestamp, and a quoted line or command;
- this instruction: report what went wrong and what it cost (turns, minutes, rework, the user's patience), not a recap of the session.

Meanwhile, read the steering yourself for the steering, no-op and parity categories: `CLAUDE.md`, `.claude/agents/*`, `.claude/skills/*/SKILL.md`, their `.pi/` mirrors, and the memory index with its files.

## 3. Categories

- **Navigation.** Did the agent take long to find a file or a fact? Did a hidden coupling between files bite? Candidates are a pointer in CLAUDE.md's Layout or Commands, in a skill, or an entry reachable through `tools/spec.py`. Known couplings include the `.claude` and `.pi` mirrors, and `SUITE_FREE_*` in `tools/gate.py` for each new tool.
- **Automated checks.** The guardrail already exists: the pre-commit hook runs `gate.py --fast`, and `make gate` adds, as far as the changed paths reach, type checks, vet, `check-arch`, unit and tool tests, the lockfile and signature checks, step lint and the suite. The finding is a mistake that got past them and reached the reviewer, landing, or the user. Also report a check that exists but was skipped, unwired or silently broken, and a worktree where the hook was not installed. There is no CI, by choice.
- **Coding standards.** Should the reviewer (`.claude/agents/reviewer.md` and its `.pi/agents/` copy) enforce a new rule, or drop or clarify one? First classify the violation. A mechanical one gets a deterministic check, not a rule. Mechanical means a fixed syntactic pattern, a banned API, an import shape, or a file-location rule. The check goes in `tools/step_lint.py`, `check-arch`, `tools/worktree_guard.py`, tsc or svelte-check, or an Odin vet, whichever is cheapest.
- **Steering size.** Is CLAUDE.md, an agent file, a skill or the memory carrying instructions that belong in a check, a skill read on demand, or nowhere?
- **No-ops.** Which steering lines changed no behavior in the sessions: rules never relevant, never followed, or already enforced by a check?
- **Tool economy.** Look for expensive calls: large reads, repeated reads, unfiltered gate, `test-bdd` or `spec.py` output, images read in bulk, and subagents on a stronger model than the task needed. Look also for repo tooling whose output wastes tokens.
- **Information access.** Was a crucial fact unavailable to the agent? Examples are server logs, the metrics endpoint, `spec.py --failed`, screenshots, and a running board.
- **Orchestration.** Did a `/skill:change`, `/skill:experiment` or `/skill:tidy-branch` run stall? Signs are many spec-writer rounds, reviewer rejections, gate reruns, land failures, subagents stopped or out of turns, and work redone after a handover.
- **Harness parity.** Did one harness behave worse because its skill or agent copy drifted from the other, or lacks something the other has?
- **User corrections.** Did the user correct the agent? A correction given twice is a missing rule, check or memory. Check `MEMORY.md` before proposing a memory.

## 4. Synthesize

Merge the batch findings. Keep a finding only if it appears in two or more sessions or cost a lot in one. Drop findings that the current tree already fixes: check `git log` since the session's date, and read the file the finding names. Rank the rest by cost × frequency ÷ effort. When two remedies fix the same problem:

- prefer a check over a rule;
- prefer deleting a line over adding one;
- prefer a pointer over a paragraph.

## 5. Report

Report in the terminal, most valuable first. Number each finding and give:

- its category;
- the evidence: the session ids and dates, with one quoted line;
- what it cost;
- the proposed change: the exact file, and whether it is a check, a rule, a pointer, a tool, a memory, or a deletion;
- its effort: S, M or L.

End with the no-ops and deletions as their own short list, then ask which proposals to take. Do not edit anything in this session unless the user asks for it.
