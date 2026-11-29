#!/usr/bin/env -S uv run
"""Check spec-to-scenario traceability and generate acceptance.md."""

import argparse
import json
import re
import sys
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

from gherkin.parser import Parser

ROOT = Path(__file__).resolve().parents[1]
SPEC = ROOT / "spec" / "vtt-spec.md"
FEATURES = ROOT / "tests" / "features"
RESULTS = ROOT / "out" / "bdd-results.json"

ID_DEF_RE = re.compile(r"^\s*(?:- |\| )\[([A-Z]+-\d+[a-z]?)\](?! \(tombstone\))", re.M)
ENTRY_RE = re.compile(r"^\s*(?:- |\| )\[([A-Z]+-\d+[a-z]?)\]", re.M)
ID_TAG_RE = re.compile(r"[A-Z]+-\d+[a-z]?")
RFC_RE = re.compile(r"\b(MUST|SHOULD|MAY)\b")
LAYERS = {"http", "ui"}
STRUCTURAL_PREFIXES = ("ARCH-", "TRACE-")


@dataclass
class Scenario:
    file: str
    name: str
    tags: list[str]
    line: int = 0

    @property
    def ids(self) -> list[str]:
        return [t for t in self.tags if ID_TAG_RE.fullmatch(t)]

    @property
    def layers(self) -> list[str]:
        return [t for t in self.tags if t in LAYERS]


@dataclass
class SpecEntry:
    id: str
    line: int
    text: str

    @property
    def tombstone(self) -> bool:
        return self.text.split("]", 1)[1].startswith(" (tombstone)")


def parse_entries(text: str) -> list[SpecEntry]:
    entries: list[SpecEntry] = []
    current: SpecEntry | None = None
    for number, line in enumerate(text.splitlines(), 1):
        match = ENTRY_RE.match(line)
        if match:
            current = SpecEntry(match.group(1), number, line.strip())
            entries.append(current)
        elif current and line.strip() and not line.startswith(("#", "- ")):
            current.text += "\n" + line.rstrip()
        else:
            current = None
    return entries


def spec_ids() -> list[str]:
    return ID_DEF_RE.findall(SPEC.read_text())


def _walk(children: list[dict], file: str, inherited: list[str]) -> Iterator[Scenario]:
    for child in children:
        if "rule" in child:
            rule = child["rule"]
            tags = inherited + [t["name"][1:] for t in rule["tags"]]
            yield from _walk(rule["children"], file, tags)
        elif "scenario" in child:
            scenario = child["scenario"]
            tags = inherited + [t["name"][1:] for t in scenario["tags"]]
            yield Scenario(file, scenario["name"], tags, scenario["location"]["line"])


def load_scenarios() -> list[Scenario]:
    scenarios: list[Scenario] = []
    for path in sorted(FEATURES.glob("*.feature")):
        feature = Parser().parse(path.read_text())["feature"]
        tags = [t["name"][1:] for t in feature["tags"]]
        scenarios.extend(_walk(feature["children"], path.name, tags))
    return scenarios


def load_results(path: Path = RESULTS) -> dict[tuple[str, str], str]:
    if not path.exists():
        return {}
    return {(r["file"], r["scenario"]): r["status"] for r in json.loads(path.read_text())}


def rfc_violations() -> list[str]:
    body = SPEC.read_text().split("## GOAL", 1)[1]
    violations: list[str] = []
    in_statement = False
    for line in body.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            in_statement = False
        elif ID_DEF_RE.match(line):
            in_statement = True
        elif RFC_RE.search(line) and not in_statement:
            violations.append(stripped)
    return violations


def trace_errors(ids: list[str], scenarios: list[Scenario]) -> list[str]:
    known = set(ids)
    errors: list[str] = []
    for s in scenarios:
        where = f"{s.file}: {s.name}"
        if not s.ids:
            errors.append(f"TRACE-2 no ID tag: {where}")
        if len(s.layers) != 1:
            errors.append(f"TRACE-2 needs exactly one layer tag: {where}")
        errors.extend(f"TRACE-2 unknown ID {i}: {where}" for i in s.ids if i not in known)
        if "wip" in s.tags:
            errors.append(f"TRACE-3 @wip scenario: {where}")

    covered = {i for s in scenarios for i in s.ids}
    required = [i for i in ids if not i.startswith(STRUCTURAL_PREFIXES)]
    errors.extend(f"TRACE-1 uncovered ID: {i}" for i in required if i not in covered)
    errors.extend(f"TRACE-4 keyword outside an ID: {v}" for v in rfc_violations())
    return errors


def id_status(id_: str, scenarios: list[Scenario], results: dict[tuple[str, str], str]) -> str:
    statuses = [results.get((s.file, s.name), "NOT RUN") for s in scenarios if id_ in s.ids]
    if statuses and all(st == "PASS" for st in statuses):
        return "GREEN"
    return "RED" if "FAIL" in statuses else "NOT RUN"


def render(ids: list[str], scenarios: list[Scenario], results: dict[tuple[str, str], str]) -> str:
    required = [i for i in ids if not i.startswith(STRUCTURAL_PREFIXES)]
    statuses = {i: id_status(i, scenarios, results) for i in required}
    passed = sum(results.get((s.file, s.name)) == "PASS" for s in scenarios)
    green = sum(st == "GREEN" for st in statuses.values())

    lines = [
        "# Acceptance matrix (generated)",
        "",
        f"IDs green: {green}/{len(required)}. Scenarios passing: {passed}/{len(scenarios)}.",
        "",
        "| ID | Status | Scenarios | Layers |",
        "|----|--------|-----------|--------|",
    ]
    for i in required:
        matching = [s for s in scenarios if i in s.ids]
        layers = ", ".join(sorted({l for s in matching for l in s.layers}))
        lines.append(f"| {i} | {statuses[i]} | {len(matching)} | {layers} |")

    lines += ["", "## Scenarios", "", "| File | Scenario | Status |", "|------|----------|--------|"]
    for s in scenarios:
        lines.append(f"| {s.file} | {s.name} | {results.get((s.file, s.name), 'NOT RUN')} |")
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--todo", action="store_true", help="list IDs that are not green")
    parser.add_argument("--out", default=str(ROOT / "acceptance.md"))
    parser.add_argument("--results", default=str(RESULTS), help="the scenario results to render")
    args = parser.parse_args()

    ids = spec_ids()
    scenarios = load_scenarios()
    results = load_results(Path(args.results))

    if args.todo:
        for i in ids:
            if not i.startswith(STRUCTURAL_PREFIXES) and id_status(i, scenarios, results) != "GREEN":
                print(i)
        return 0

    Path(args.out).write_text(render(ids, scenarios, results))

    errors = trace_errors(ids, scenarios)
    for error in errors:
        print(error)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
