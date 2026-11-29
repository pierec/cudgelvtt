#!/usr/bin/env -S uv run
"""Land one branch on main and clean up its worktree, or prune worktrees whose branch is already merged.

Landing refuses unless the branch exists, its worktree is clean, the main checkout is on main, and no
tracked change in the main checkout overlaps the files the branch would bring. A branch that does not
yet contain main's tip is rebased in its worktree and re-gated with make gate FINAL=1 (override the
command with LAND_GATE_CMD); then main is fast-forwarded, never merged, and the worktree and branch
are removed with the safe forms (git worktree remove, git branch -d).
"""

import argparse
import os
import shlex
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

MAIN = "main"
DEFAULT_GATE = "make gate FINAL=1"
DEPLOY_MARKER = "cudgelvtt-deploy"
WORKTREE_PREFIX = "cudgelvtt-"


@dataclass(frozen=True)
class Worktree:
    path: Path
    head: str
    branch: str | None


@dataclass(frozen=True)
class LandState:
    branch: str
    branch_exists: bool
    branch_worktree: Worktree | None
    worktree_dirty: list[str]
    main_branch: str | None
    main_dirty: list[str]
    incoming: set[str]


class LandError(Exception):
    pass


def parse_worktrees(porcelain: str) -> list[Worktree]:
    worktrees: list[Worktree] = []
    for block in porcelain.strip().split("\n\n"):
        fields = dict(line.split(" ", 1) if " " in line else (line, "") for line in block.splitlines())
        if "worktree" not in fields:
            continue

        branch = fields.get("branch")
        if branch is not None:
            branch = branch.removeprefix("refs/heads/")
        worktrees.append(Worktree(Path(fields["worktree"]), fields.get("HEAD", ""), branch))
    return worktrees


def status_paths(porcelain: str) -> list[str]:
    return [line[3:].split(" -> ")[-1] for line in porcelain.splitlines() if line]


def refusals(state: LandState) -> list[str]:
    reasons: list[str] = []

    if state.branch == MAIN:
        return [f"{MAIN} is where branches land; name the branch to land"]
    if not state.branch_exists:
        return [f"branch {state.branch} does not exist"]

    if state.branch_worktree is None:
        reasons.append(f"branch {state.branch} is not checked out in any worktree; add one with git worktree add")
    elif state.worktree_dirty:
        reasons.append(f"the worktree {state.branch_worktree.path} has uncommitted changes: " + ", ".join(state.worktree_dirty))

    if state.main_branch != MAIN:
        reasons.append(f"the main checkout is on {state.main_branch or 'a detached HEAD'}, not {MAIN}")

    if overlap := sorted(set(state.main_dirty) & state.incoming):
        reasons.append("the main checkout has uncommitted changes to files this branch changes: " + ", ".join(overlap))
    return reasons


def needs_gate(contains_main: bool, forced: bool) -> bool:
    return forced or not contains_main


def prune_candidates(
    worktrees: list[Worktree],
    merged_branches: set[str],
    merged_heads: set[str],
    main_head: str,
) -> tuple[list[Worktree], list[tuple[Worktree, str]]]:
    selected: list[Worktree] = []
    skipped: list[tuple[Worktree, str]] = []

    for worktree in worktrees[1:]:
        if DEPLOY_MARKER in worktree.path.parts:
            continue

        if worktree.branch is None:
            if not worktree.path.name.startswith(WORKTREE_PREFIX):
                continue
            merged = worktree.head in merged_heads
        else:
            merged = worktree.branch in merged_branches

        if not merged:
            continue
        if worktree.head == main_head:
            skipped.append((worktree, "at main's tip: fresh or just merged; pruned once main moves on"))
        else:
            selected.append(worktree)
    return selected, skipped


def run(directory: Path, *command: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(command, cwd=directory, capture_output=True, text=True, check=False)


def git(directory: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return run(directory, "git", *args)


def git_out(directory: Path, *args: str) -> str:
    result = git(directory, *args)
    if result.returncode != 0:
        raise LandError(f"git {' '.join(args)} failed in {directory}: {result.stderr.strip()}")
    return result.stdout.strip()


def status(directory: Path, *args: str) -> list[str]:
    result = git(directory, "status", "--porcelain", *args)
    if result.returncode != 0:
        raise LandError(f"git status failed in {directory}: {result.stderr.strip()}")
    return status_paths(result.stdout)


def list_worktrees(directory: Path) -> list[Worktree]:
    return parse_worktrees(git_out(directory, "worktree", "list", "--porcelain"))


def branch_exists(directory: Path, branch: str) -> bool:
    return git(directory, "rev-parse", "--verify", "--quiet", f"refs/heads/{branch}").returncode == 0


def is_ancestor(directory: Path, ancestor: str, descendant: str) -> bool:
    return git(directory, "merge-base", "--is-ancestor", ancestor, descendant).returncode == 0


def gather_state(main: Path, worktrees: list[Worktree], branch: str) -> LandState:
    exists = branch_exists(main, branch)
    checkout = next((w for w in worktrees if w.branch == branch), None)
    main_branch = git(main, "symbolic-ref", "--quiet", "--short", "HEAD").stdout.strip() or None
    incoming = set(git_out(main, "diff", "--name-only", f"{MAIN}...{branch}").splitlines()) if exists else set()
    return LandState(
        branch=branch,
        branch_exists=exists,
        branch_worktree=checkout,
        worktree_dirty=status(checkout.path) if checkout else [],
        main_branch=main_branch,
        main_dirty=status(main, "--untracked-files=no"),
        incoming=incoming,
    )


def run_gate(worktree: Path) -> None:
    command = shlex.split(os.environ.get("LAND_GATE_CMD", DEFAULT_GATE))
    print(f"land: gating: {' '.join(command)}")
    if subprocess.run(command, cwd=worktree, check=False).returncode != 0:
        raise LandError(f"the gate failed in {worktree}; main is untouched")


def commit_regenerated_acceptance(worktree: Path, branch: str) -> bool:
    if not git_out(worktree, "status", "--porcelain", "--", "acceptance.md"):
        return False

    git_out(worktree, "add", "acceptance.md")
    git_out(worktree, "commit", "-m", f"doc: regenerate acceptance for {branch}")
    return True


def rebase_onto_main(worktree: Path, branch: str) -> None:
    if git(worktree, "rebase", MAIN).returncode != 0:
        raise LandError(
            f"rebasing {branch} onto {MAIN} stopped on a conflict. Resolve it in {worktree} "
            "(git rebase --continue, or git rebase --abort), then run land again"
        )


def remove_worktree(main: Path, worktree: Worktree) -> None:
    git_out(main, "worktree", "remove", str(worktree.path))
    if worktree.branch:
        git_out(main, "branch", "-d", worktree.branch)


def land(main: Path, branch: str, force_gate: bool, keep: bool, dry_run: bool) -> None:
    worktrees = list_worktrees(main)
    state = gather_state(main, worktrees, branch)

    if reasons := refusals(state):
        raise LandError("refusing to land " + branch + ":\n  " + "\n  ".join(reasons))

    assert state.branch_worktree is not None
    worktree = state.branch_worktree
    contains_main = is_ancestor(main, MAIN, branch)
    gate = needs_gate(contains_main, force_gate)

    plan = [
        "already contains main" if contains_main else f"rebase {branch} onto {MAIN} in {worktree.path}",
        "run the gate and commit acceptance.md if it changed" if gate else "skip the gate (main has not moved since the branch was cut)",
        f"fast-forward {MAIN}",
        "keep the worktree and branch" if keep else f"remove {worktree.path} and delete {branch}",
    ]
    if dry_run:
        print(f"land: plan for {branch}:\n  " + "\n  ".join(plan))
        return

    if not contains_main:
        rebase_onto_main(worktree.path, branch)
    if gate:
        run_gate(worktree.path)
        commit_regenerated_acceptance(worktree.path, branch)

    if leftovers := status(worktree.path):
        raise LandError(f"the worktree is dirty after the gate ({', '.join(leftovers)}); main is untouched")

    result = git(main, "merge", "--ff-only", branch)
    if result.returncode != 0:
        raise LandError(f"main could not fast-forward to {branch}; run land again: {result.stderr.strip()}")

    if not keep:
        remove_worktree(main, worktree)
    print(f"land: {branch} is on {MAIN} at {git_out(main, 'rev-parse', '--short', MAIN)}" + ("" if keep else "; worktree and branch removed"))


def prune(main: Path, act: bool) -> None:
    worktrees = list_worktrees(main)
    merged_branches = {line.strip("* +") for line in git_out(main, "branch", "--merged", MAIN).splitlines()}
    main_head = git_out(main, "rev-parse", MAIN)
    merged_heads = {w.head for w in worktrees[1:] if w.branch is None and is_ancestor(main, w.head, MAIN)}
    selected, skipped = prune_candidates(worktrees, merged_branches, merged_heads, main_head)

    for worktree, reason in skipped:
        print(f"land: skip {worktree.path} ({worktree.branch or 'detached'}): {reason}")

    for worktree in selected:
        label = f"{worktree.path} ({worktree.branch or 'detached'})"
        if dirty := status(worktree.path):
            print(f"land: skip {label}: uncommitted changes: {', '.join(dirty)}")
        elif act:
            remove_worktree(main, worktree)
            print(f"land: removed {label}")
        else:
            print(f"land: would remove {label}")

    if not selected:
        print("land: no merged worktrees to prune")
    elif not act:
        print("land: dry run; pass --yes to remove them")


def main_checkout(directory: Path) -> Path:
    return list_worktrees(directory)[0].path


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("branch", nargs="?", help="the branch to land on main")
    parser.add_argument("--gate", action="store_true", help="re-run the final gate even if the branch already contains main")
    parser.add_argument("--keep", action="store_true", help="keep the worktree and branch after landing")
    parser.add_argument("--dry-run", action="store_true", help="print the plan without acting")
    parser.add_argument("--prune", action="store_true", help="remove worktrees whose branch is merged into main (dry run unless --yes)")
    parser.add_argument("--yes", action="store_true", help="with --prune, actually remove")
    args = parser.parse_args()

    if args.prune == bool(args.branch):
        parser.error("give a branch to land, or --prune")
    if args.yes and not args.prune:
        parser.error("--yes only applies to --prune")

    try:
        main_path = main_checkout(Path.cwd())
        if args.prune:
            prune(main_path, args.yes)
        else:
            land(main_path, args.branch, args.gate, args.keep, args.dry_run)
    except LandError as failure:
        print(f"land: {failure}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
