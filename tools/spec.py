#!/usr/bin/env -S uv run
"""Print spec entries by ID or glob, with their scenarios, the step conventions and the last failures."""

import argparse
import fnmatch
import json
import re
import sys
from pathlib import Path

import spec_coverage as sc

TESTING = sc.ROOT / "spec" / "vtt-testing.md"
CONVENTION_HEADINGS = ("Adding steps", "Step conventions")


def match_entries(patterns: list[str], entries: list[sc.SpecEntry]) -> tuple[list[sc.SpecEntry], list[str]]:
    matched: list[sc.SpecEntry] = []
    unknown: list[str] = []
    for pattern in patterns:
        found = [e for e in entries if fnmatch.fnmatchcase(e.id, pattern)]
        matched.extend(e for e in found if e not in matched)
        if not found:
            unknown.append(pattern)
    return matched, unknown


def section(text: str, heading: str) -> str:
    match = re.search(rf"^## {re.escape(heading)}\n(.*?)(?=^## |\Z)", text, re.M | re.S)
    return f"## {heading}\n{match.group(1).rstrip()}\n" if match else ""


def conventions(text: str) -> str:
    return "\n".join(s for s in (section(text, h) for h in CONVENTION_HEADINGS) if s)


def scenario_lines(
    id_: str, scenarios: list[sc.Scenario], results: dict[tuple[str, str], str]
) -> list[str]:
    def status(s: sc.Scenario) -> str:
        return results.get((s.file, s.name), "NOT RUN")

    return [
        f"  {status(s)} tests/features/{s.file}:{s.line} {s.name}"
        for s in scenarios
        if id_ in s.ids
    ] or ["  (no scenarios)"]


def format_entry(entry: sc.SpecEntry) -> str:
    return f"spec/vtt-spec.md:{entry.line}\n{entry.text}"


def failed_lines(
    scenarios: list[sc.Scenario], results: dict[tuple[str, str], str]
) -> list[str]:
    by_key = {(s.file, s.name): s for s in scenarios}
    lines: list[str] = []
    for (file, name), status in results.items():
        if status != "PASS" and status != "SKIP":
            s = by_key.get((file, name))
            where = f"tests/features/{file}:{s.line}" if s else f"tests/features/{file}"
            ids = " ".join(s.ids) if s else "?"
            lines.append(f"{status} {where} {name} [{ids}]")
    return lines


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ids", nargs="*", metavar="ID", help="spec ID or glob, such as ROOM-7b or FRAME-*")
    parser.add_argument("--scenarios", action="store_true", help="list the scenarios tagged with each ID")
    parser.add_argument("--conventions", action="store_true", help="print the step conventions")
    parser.add_argument("--failed", action="store_true", help="list scenarios that failed in the last run")
    args = parser.parse_args()

    blocks: list[str] = []
    status = 0

    if args.conventions:
        blocks.append(conventions(TESTING.read_text()))

    if args.failed:
        if not sc.RESULTS.exists():
            blocks.append(f"no results: {sc.RESULTS.relative_to(sc.ROOT)} is absent (run make test-bdd)")
        else:
            failed = failed_lines(sc.load_scenarios(), sc.load_results())
            blocks.append("\n".join(failed) if failed else "no failures in the last run")

    if args.ids:
        entries, unknown = match_entries(args.ids, sc.parse_entries(sc.SPEC.read_text()))
        scenarios = sc.load_scenarios() if args.scenarios else []
        results = sc.load_results() if args.scenarios else {}
        for entry in entries:
            block = format_entry(entry)
            if args.scenarios:
                block += "\n" + "\n".join(scenario_lines(entry.id, scenarios, results))
            blocks.append(block)
        for pattern in unknown:
            print(f"unknown ID: {pattern}", file=sys.stderr)
            status = 1

    if not blocks and status == 0:
        parser.print_usage(sys.stderr)
        return 2

    print("\n\n".join(blocks))
    return status


if __name__ == "__main__":
    sys.exit(main())
