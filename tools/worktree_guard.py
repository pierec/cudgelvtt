"""Claude Code PreToolUse hook: keep every change in a linked worktree on its own branch.

The main checkout stays on main and only receives merges. Edits to tracked
paths and commits there, or in any worktree on main, are refused. Git-ignored
paths such as out/ stay writable everywhere. Paths outside this repository pass.
"""

import json
import os
import shlex
import subprocess
import sys
from pathlib import Path

REASON = (
    "The main checkout stays on main. Create a worktree: "
    "git worktree add -b <type>/<slug> ../cudgelvtt-<slug> main, then work there."
)

EDIT_TOOLS = {"Edit", "Write", "NotebookEdit"}
COMMITTING_SUBCOMMANDS = {"commit", "cherry-pick", "revert", "am"}
SEPARATORS = {";", "&&", "||", "|", "&", "(", ")"}
GLOBAL_VALUE_OPTIONS = {
    "-C", "-c", "--config-env", "--exec-path", "--git-dir", "--work-tree", "--namespace", "--super-prefix",
}


def git(directory: Path, *args: str) -> list[str] | None:
    result = subprocess.run(
        ["git", "-C", str(directory), *args], capture_output=True, text=True, check=False
    )
    if result.returncode != 0:
        return None
    return result.stdout.splitlines()


def existing_dir(path: Path) -> Path | None:
    for candidate in (path, *path.parents):
        if candidate.is_dir():
            return candidate
    return None


def common_dir(directory: Path) -> str | None:
    lines = git(directory, "rev-parse", "--path-format=absolute", "--git-common-dir")
    return lines[0] if lines else None


def on_main_checkout(directory: Path, repository: str) -> bool:
    lines = git(
        directory, "rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir", "--abbrev-ref", "HEAD"
    )
    if not lines or len(lines) < 3:
        return False

    git_dir, common, branch = lines[:3]
    if common != repository:
        return False
    return git_dir == common or branch == "main"


def ignored(path: Path, directory: Path) -> bool:
    result = subprocess.run(
        ["git", "-C", str(directory), "check-ignore", "-q", str(path)],
        capture_output=True,
        check=False,
    )
    return result.returncode == 0


def edit_blocked(raw: str, cwd: Path, repository: str) -> bool:
    path = (cwd / Path(raw).expanduser()).resolve()
    directory = existing_dir(path)
    if directory is None or not on_main_checkout(directory, repository):
        return False
    return not ignored(path, directory)


def commands(command: str) -> list[list[str]]:
    lexer = shlex.shlex(command, posix=True, punctuation_chars=";&|()")
    lexer.whitespace_split = True

    result: list[list[str]] = [[]]
    try:
        for token in lexer:
            if token in SEPARATORS or set(token) <= set(";&|"):
                result.append([])
            else:
                result[-1].append(token)
    except ValueError:
        return [command.split()]
    return [tokens for tokens in result if tokens]


def git_target(args: list[str], directory: Path) -> tuple[str | None, Path]:
    index = 0
    while index < len(args):
        value = args[index]
        if value in GLOBAL_VALUE_OPTIONS:
            if value == "-C" and index + 1 < len(args):
                directory = directory / Path(args[index + 1]).expanduser()
            index += 2
        elif value.startswith("-"):
            index += 1
        else:
            return value, directory
    return None, directory


def strip_env(tokens: list[str]) -> list[str]:
    index = 0
    while index < len(tokens) and ("=" in tokens[index] or tokens[index] in {"env", "command"}):
        index += 1
    return tokens[index:]


def commits_on_main(tokens: list[str], directory: Path) -> Path | None:
    tokens = strip_env(tokens)
    if not tokens:
        return None

    program = Path(tokens[0]).name
    if program == "git":
        subcommand, target = git_target(tokens[1:], directory)
        return target if subcommand in COMMITTING_SUBCOMMANDS else None
    if any(Path(token).name == "contract_commit.py" for token in tokens):
        return directory
    return None


def bash_blocked(command: str, cwd: Path, repository: str) -> bool:
    directory = cwd
    for tokens in commands(command):
        if tokens[0] == "cd" and len(tokens) > 1:
            directory = directory / Path(tokens[1]).expanduser()
            continue

        target = commits_on_main(tokens, directory)
        if target is not None:
            existing = existing_dir(target.resolve())
            if existing is not None and on_main_checkout(existing, repository):
                return True
    return False


def blocked(event: dict[str, object], project: Path) -> bool:
    repository = common_dir(project)
    if repository is None:
        return False

    cwd = Path(str(event.get("cwd") or project))
    tool = event.get("tool_name")
    tool_input = event.get("tool_input")
    if not isinstance(tool_input, dict):
        return False

    if tool in EDIT_TOOLS:
        raw = tool_input.get("file_path") or tool_input.get("notebook_path")
        return isinstance(raw, str) and edit_blocked(raw, cwd, repository)
    if tool == "Bash":
        command = tool_input.get("command")
        return isinstance(command, str) and bash_blocked(command, cwd, repository)
    return False


def main() -> int:
    try:
        event = json.load(sys.stdin)
    except json.JSONDecodeError:
        return 0

    project = Path(os.environ.get("CLAUDE_PROJECT_DIR") or Path(__file__).resolve().parent.parent)
    if isinstance(event, dict) and blocked(event, project):
        print(REASON, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
