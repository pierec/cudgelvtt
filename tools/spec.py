#!/usr/bin/env -S uv run
"""Print spec entries by ID or glob, find or outline them by topic, find step definitions, and show their scenarios, the testing notes and the last failures."""

import argparse
import fnmatch
import json
import re
import sys
from pathlib import Path

import spec_coverage as sc
import step_lint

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


def headings(text: str) -> list[str]:
    return re.findall(r"^## (.+)$", text, re.M)


def testing_sections(text: str, query: str) -> str:
    if not query:
        return "\n".join(headings(text))

    wanted = [h for h in headings(text) if query.lower() in h.lower()]
    return "\n".join(section(text, h) for h in wanted)


def summary(entry: sc.SpecEntry, width: int = 140) -> str:
    body = re.sub(r"^- \[[^\]]+\]\s*", "", " ".join(entry.text.split()))
    return body if len(body) <= width else body[: width - 1] + "…"


def summary_line(entry: sc.SpecEntry, scenarios: list[sc.Scenario]) -> str:
    count = sum(1 for s in scenarios if entry.id in s.ids)
    return f"{entry.id}  [{count}]  {summary(entry)}"


def find_entries(query: str, entries: list[sc.SpecEntry]) -> list[sc.SpecEntry]:
    patterns = [re.compile(rf"\b{re.escape(w)}", re.I) for w in query.split()]
    return [e for e in entries if all(p.search(e.text) for p in patterns)]


def match_words(query: str, text: str) -> bool:
    return all(re.search(rf"\b{re.escape(w)}", text, re.I) for w in query.split())


def step_lines(query: str, definitions: list[step_lint.Definition]) -> list[str]:
    lines = []
    for d in sorted(definitions, key=lambda d: (d.file, d.line)):
        if match_words(query, d.pattern):
            kind = f"@{d.type}" if d.type else "@step"
            where = f"{Path(d.file).relative_to(step_lint.ROOT)}:{d.line}"
            lines.append(f"{where}  {kind}  {d.pattern}")
    return lines


def outline_entries(prefix: str, entries: list[sc.SpecEntry]) -> list[sc.SpecEntry]:
    return [e for e in entries if e.id.startswith(prefix.upper() + "-")]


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
    parser.add_argument("--find", metavar="WORDS", help="one line per entry whose text has every word, with its scenario count")
    parser.add_argument("--steps", metavar="WORDS", help="one line per step definition whose pattern has every word")
    parser.add_argument("--outline", metavar="SECTION", help="one line per entry of a section, such as UI or ROOM")
    parser.add_argument(
        "--testing",
        nargs="?",
        const="",
        metavar="HEADING",
        help="print the vtt-testing.md section whose heading contains HEADING; without one, list the headings",
    )
    parser.add_argument("--failed", action="store_true", help="list scenarios that failed in the last run")
    args = parser.parse_args()

    blocks: list[str] = []
    status = 0

    if args.conventions:
        blocks.append(conventions(TESTING.read_text()))

    if args.testing is not None:
        blocks.append(testing_sections(TESTING.read_text(), args.testing) or "no such section")

    if args.find or args.outline:
        all_entries = sc.parse_entries(sc.SPEC.read_text())
        scenarios = sc.load_scenarios()
        found = find_entries(args.find, all_entries) if args.find else outline_entries(args.outline, all_entries)
        blocks.append("\n".join(summary_line(e, scenarios) for e in found) or "no entries")

    if args.steps:
        definitions = [d for d, _ in step_lint.load_definitions()]
        blocks.append("\n".join(step_lines(args.steps, definitions)) or "no steps")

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
