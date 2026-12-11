#!/usr/bin/env -S uv run
"""Commit an approved spec or scenario change through the contract gate."""

import argparse
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CONTRACT_ENV = "CUDGEL_CONTRACT_COMMIT"
PATHS: dict[str, tuple[str, ...]] = {
    "spec": ("spec/vtt-spec.md", "spec/vtt-decisions.md"),
    "scenarios": ("tests/features",),
}
MESSAGE_TYPE = {"spec": "doc", "scenarios": "test"}
REBASE_STATES = ("rebase-merge", "rebase-apply", "MERGE_HEAD", "CHERRY_PICK_HEAD")


class ContractError(Exception):
    pass


def git(*args: str, env: dict[str, str] | None = None, check: bool = True) -> str:
    result = subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, env=env)
    if check and result.returncode != 0:
        raise ContractError(f"git {' '.join(args)} failed: {result.stderr.strip()}")
    return result.stdout


def require_branch() -> None:
    branch = git("symbolic-ref", "--quiet", "--short", "HEAD", check=False).strip()
    if not re.fullmatch(r"(feat|fix)/.+", branch):
        raise ContractError(f"contract commits belong on a feat/ or fix/ branch, not {branch or 'a detached HEAD'}")

    git_dir = Path(git("rev-parse", "--absolute-git-dir").strip())
    for state in REBASE_STATES:
        if (git_dir / state).exists():
            raise ContractError(f"cannot commit during an in-progress {state}")


def changed_entries(pathspecs: tuple[str, ...]) -> list[tuple[str, str]]:
    raw = git("status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames", "--", *pathspecs)
    return [(record[:2], record[3:]) for record in raw.split("\0") if record]


def stage(kind: str) -> list[str]:
    if staged := git("diff", "--cached", "--name-only", "--no-renames").splitlines():
        raise ContractError("unstage other files first: " + ", ".join(staged))

    entries = changed_entries(PATHS[kind])
    if not entries:
        raise ContractError(f"no {kind} changes to commit")

    if removed := [path for status, path in entries if "D" in status or "R" in status]:
        raise ContractError("contract commits cannot delete or rename protected files: " + ", ".join(removed))

    paths = [path for _, path in entries]
    git("add", "--", *paths)
    if set(git("diff", "--cached", "--name-only", "--no-renames").splitlines()) != set(paths):
        raise ContractError("the staged files do not match the intended contract files")
    return paths


def check_message(kind: str, message: str) -> None:
    subject = message.splitlines()[0] if message else ""
    if not re.fullmatch(rf"{MESSAGE_TYPE[kind]}(\([a-z-]+\))?: .+", subject):
        raise ContractError(f"{kind} commits need a {MESSAGE_TYPE[kind]}: message")
    if "co-authored-by" in message.lower():
        raise ContractError("do not add a Co-Authored-By line")


def commit(message: str, paths: list[str]) -> None:
    env = {**os.environ, CONTRACT_ENV: "1"}
    result = subprocess.run(["git", "commit", "-m", message], cwd=ROOT, env=env)
    if result.returncode != 0:
        git("reset", "-q", "--", *paths)
        raise ContractError("the contract gate rejected the commit; the index was restored")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--kind", choices=sorted(PATHS), required=True, help="which protected files to commit")
    parser.add_argument("--message", required=True, help="the conventional commit message")
    args = parser.parse_args()

    message = args.message.strip()
    try:
        require_branch()
        check_message(args.kind, message)

        paths = stage(args.kind)
        commit(message, paths)
    except ContractError as error:
        print(f"contract-commit: FAIL: {error}", file=sys.stderr)
        return 1

    print(f"contract-commit: {message.splitlines()[0]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
