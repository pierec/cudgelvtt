#!/usr/bin/env -S uv run
"""Check that every thread the server starts inherits the starting thread's context.

A thread started without `init_context` runs with the runtime's default context, whose logger
drops every line, so anything logged on it is lost (ADR 0039). Each `thread.create*` or
`thread.run*` call in product code, under whatever name `core:thread` is imported, must pass an
`init_context = …` argument other than `nil`. Test files are exempt.
"""

import argparse
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT / "server" / "src"

THREAD_IMPORT = re.compile(r'^\s*import\s+(?:(\w+)\s+)?"core:thread"', re.MULTILINE)
INIT_CONTEXT = re.compile(r"\binit_context\s*=(?!=)\s*(?!nil\b)\S")
OPENERS = "([{"
CLOSERS = ")]}"


def blank_comments_and_literals(source: str) -> str:
    """The source with comments and string, rune and raw literals blanked, offsets kept."""
    out = list(source)
    index = 0

    def blank(start: int, end: int) -> None:
        for position in range(start, end):
            if out[position] != "\n":
                out[position] = " "

    while index < len(source):
        if source.startswith("//", index):
            end = source.find("\n", index)
            end = len(source) if end < 0 else end
            blank(index, end)
            index = end
        elif source.startswith("/*", index):
            depth, end = 1, index + 2
            while end < len(source) and depth > 0:
                if source.startswith("/*", end):
                    depth, end = depth + 1, end + 2
                elif source.startswith("*/", end):
                    depth, end = depth - 1, end + 2
                else:
                    end += 1
            blank(index, end)
            index = end
        elif source[index] in "\"'":
            quote, end = source[index], index + 1
            while end < len(source) and source[end] != quote and source[end] != "\n":
                end += 2 if source[end] == "\\" else 1
            blank(index + 1, min(end, len(source)))
            index = end + 1
        elif source[index] == "`":
            end = source.find("`", index + 1)
            end = len(source) if end < 0 else end
            blank(index + 1, end)
            index = end + 1
        else:
            index += 1

    return "".join(out)


def top_level_arguments(code: str, open_paren: int) -> str | None:
    """The call's argument text at its own nesting level, inner brackets blanked; None if unclosed."""
    depth = 0
    kept: list[str] = []

    for position in range(open_paren, len(code)):
        character = code[position]
        if character in OPENERS:
            depth += 1
            if depth == 1:
                continue
        elif character in CLOSERS:
            depth -= 1
            if depth == 0:
                return "".join(kept)
        kept.append(character if depth == 1 else " ")

    return None


def unscoped_thread_starts(path: Path) -> list[str]:
    source = path.read_text(encoding="utf-8")
    code = blank_comments_and_literals(source)
    problems = []

    for imported in THREAD_IMPORT.finditer(source):
        name = imported.group(1) or "thread"
        start_call = re.compile(rf"\b{re.escape(name)}\.((?:create|run)\w*)\s*\(")

        for call in start_call.finditer(code):
            arguments = top_level_arguments(code, call.end() - 1)
            if arguments is None or not INIT_CONTEXT.search(arguments):
                line = code.count("\n", 0, call.start()) + 1
                shown = path.relative_to(ROOT) if path.is_relative_to(ROOT) else path
                problems.append(f"{shown}:{line}: {name}.{call.group(1)} without a non-nil init_context")

    return problems


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("paths", nargs="*", type=Path, help="Odin files to check instead of the server's sources")
    args = parser.parse_args()

    paths = args.paths or [path for path in SOURCES.rglob("*.odin") if not path.name.endswith("_test.odin")]
    problems = [problem for path in sorted(paths) for problem in unscoped_thread_starts(path.resolve())]

    for problem in problems:
        print(problem, file=sys.stderr)

    if problems:
        print("Start every thread with `init_context = context`, so it logs through the server's logger (ADR 0039).", file=sys.stderr)
        return 1

    return 0


if __name__ == "__main__":
    sys.exit(main())
