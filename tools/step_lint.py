#!/usr/bin/env -S uv run
"""Check the step layer against the feature files.

Every scenario step (Outline placeholders, Backgrounds and Rules expanded by
pytest-bdd's own parser) must match exactly one step definition of its keyword
type, and every `@then` function must assert.
"""

import argparse
import ast
import glob
import importlib
import inspect
import re
import sys
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TESTS = ROOT / "tests"
FEATURES = TESTS / "features"
STEP_MODULES = TESTS / "steps"

QUOTED_RE = re.compile(r'"[^"]*"')
NUMBER_RE = re.compile(r"-?\d+(?:\.\d+)?")
PLACEHOLDER_RE = re.compile(r"<[^<>]+>")
PERSON_RE = re.compile(r"\b(?:Alice|Bob|Carol|Dave|Erin)\b")


@dataclass(frozen=True)
class Definition:
    type: str | None
    pattern: str
    file: str
    line: int

    def where(self) -> str:
        return f"{Path(self.file).relative_to(ROOT)}:{self.line} {self.pattern!r}"


@dataclass
class Finding:
    kind: str
    category: str
    location: str
    text: str
    detail: str = ""
    count: int = 1


@dataclass
class CategoryStats:
    scenarios: int = 0
    steps: int = 0
    undefined: int = 0
    ambiguous: int = 0


@dataclass
class Report:
    stats: dict[str, CategoryStats] = field(default_factory=lambda: defaultdict(CategoryStats))
    findings: list[Finding] = field(default_factory=list)


def load_definitions() -> list[tuple[Definition, object]]:
    sys.path.insert(0, str(TESTS))
    from pytest_bdd.steps import step_function_context_registry

    for path in sorted(STEP_MODULES.glob("steps_*.py")):
        importlib.import_module(f"steps.{path.stem}")

    definitions = []
    for context in list(step_function_context_registry.values()):
        func = inspect.unwrap(context.step_func)
        definitions.append(
            (
                Definition(
                    context.type,
                    context.parser.name,
                    inspect.getsourcefile(func) or "?",
                    func.__code__.co_firstlineno,
                ),
                context,
            )
        )
    return definitions


def matching(definitions: list[tuple[Definition, object]], step_type: str, text: str) -> list[Definition]:
    return [
        definition
        for definition, context in definitions
        if (definition.type is None or definition.type == step_type) and context.parser.is_matching(text)
    ]


def load_features(selected: list[str]):
    from pytest_bdd.feature import get_features

    features = get_features([str(FEATURES)])
    if not selected:
        return features

    wanted = {Path(name).stem for name in selected}
    known = {Path(f.filename).stem for f in features}
    if wanted - known:
        sys.exit(f"unknown feature(s) {sorted(wanted - known)}; known: {sorted(known)}")
    return [f for f in features if Path(f.filename).stem in wanted]


def expanded_scenarios(feature):
    for template in feature.scenarios.values():
        contexts = [c for examples in template.examples for c in examples.as_contexts()]
        for context in contexts or [{}]:
            yield template.render(context)


def check_steps(features, definitions) -> Report:
    report = Report()
    seen: dict[tuple[str, str, str], Finding] = {}

    for feature in features:
        category = Path(feature.filename).stem
        stats = report.stats[category]

        for scenario in expanded_scenarios(feature):
            stats.scenarios += 1

            for step in scenario.steps:
                stats.steps += 1
                found = matching(definitions, step.type, step.name)
                if len(found) == 1:
                    continue

                kind = "undefined" if not found else "ambiguous"
                setattr(stats, kind, getattr(stats, kind) + 1)

                key = (kind, step.type, step.name)
                if key in seen:
                    seen[key].count += 1
                    continue

                detail = "; ".join(d.where() for d in found)
                finding = Finding(
                    kind,
                    category,
                    f"{Path(feature.filename).name}:{step.line_number}",
                    f"{step.type.capitalize()} {step.name}",
                    detail,
                )
                seen[key] = finding
                report.findings.append(finding)

    return report


BUILTIN_FIXTURES = {"request", "tmp_path", "tmp_path_factory", "monkeypatch", "capsys", "caplog", "pytestconfig"}


def decorator_name(decorator: ast.expr) -> str:
    target = decorator.func if isinstance(decorator, ast.Call) else decorator
    if isinstance(target, ast.Name):
        return target.id
    return target.attr if isinstance(target, ast.Attribute) else ""


def own_nodes(func: ast.AST):
    """Nodes of `func`'s own body, not those of nested functions, lambdas or classes."""
    pending = list(ast.iter_child_nodes(func))
    while pending:
        node = pending.pop()
        yield node
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda, ast.ClassDef)):
            pending.extend(ast.iter_child_nodes(node))


def asserts(func: ast.AST) -> bool:
    for node in own_nodes(func):
        if isinstance(node, ast.Assert) and not (isinstance(node.test, ast.Constant) and node.test.value):
            return True
        if isinstance(node, ast.Call):
            name = node.func.id if isinstance(node.func, ast.Name) else getattr(node.func, "attr", "")
            if name.startswith("expect_") or name == "fail":
                return True
        if isinstance(node, ast.Raise) and node.exc is not None and "AssertionError" in ast.dump(node.exc):
            return True
    return False


def step_kind(func: ast.FunctionDef | ast.AsyncFunctionDef) -> set[str]:
    """Step keywords declared by the decorators: 'then', 'untyped' for a bare @step, or others."""
    kinds = set()
    for decorator in func.decorator_list:
        name = decorator_name(decorator)
        if name in ("given", "when", "then"):
            kinds.add(name)
        elif name == "step" and isinstance(decorator, ast.Call):
            declared = decorator.args[1] if len(decorator.args) > 1 else next((k.value for k in decorator.keywords if k.arg == "type_"), None)
            kinds.add(declared.value if isinstance(declared, ast.Constant) else "untyped")
        elif name == "step":
            kinds.add("untyped")
    return kinds


def check_assertions() -> list[Finding]:
    findings = []

    for path in sorted(STEP_MODULES.glob("*.py")):
        tree = ast.parse(path.read_text())
        relative = path.relative_to(ROOT)

        for node in ast.walk(tree):
            if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue

            kinds = step_kind(node)
            if "untyped" in kinds:
                findings.append(Finding("untyped-step", "step", f"{relative}:{node.lineno}", node.name, "@step without a keyword type cannot be checked"))
            if "then" in kinds and not asserts(node):
                findings.append(
                    Finding("no-assert", "then", f"{relative}:{node.lineno}", node.name, "@then without a real assert or expect_* call at its own level")
                )
            elif node.name.startswith("expect_") and not asserts(node):
                findings.append(
                    Finding("no-assert", "expect", f"{relative}:{node.lineno}", node.name, "expect_* helper never asserts at its own level")
                )

    return findings


def known_fixtures() -> set[str]:
    names = set(BUILTIN_FIXTURES)
    for path in [TESTS / "conftest.py", *STEP_MODULES.glob("*.py")]:
        for node in ast.walk(ast.parse(path.read_text())):
            if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            for decorator in node.decorator_list:
                if decorator_name(decorator) == "fixture":
                    named = next((k.value.value for k in getattr(decorator, "keywords", []) if k.arg == "name"), node.name)
                    names.add(named)
                for keyword in getattr(decorator, "keywords", []):
                    if keyword.arg == "target_fixture" and isinstance(keyword.value, ast.Constant):
                        names.add(keyword.value.value)
    return names


def pattern_groups(parser) -> set[str]:
    regex = getattr(parser, "regex", None)
    if regex is not None:
        return set(regex.groupindex)
    inner = getattr(parser, "parser", None)
    return set(getattr(inner, "named_fields", []) or [])


def check_parameters(definitions) -> list[Finding]:
    fixtures = known_fixtures()
    findings = []

    for definition, context in definitions:
        provided = pattern_groups(context.parser) | fixtures | {"datatable", "docstring"}
        for name, parameter in inspect.signature(context.step_func).parameters.items():
            if parameter.default is inspect.Parameter.empty and name not in provided:
                findings.append(
                    Finding("bad-param", "param", f"{Path(definition.file).relative_to(ROOT)}:{definition.line}", name, f"{name!r} is neither a pattern group nor a known fixture of {definition.pattern!r}")
                )

    return findings


def normalize(text: str) -> str:
    text = QUOTED_RE.sub('"…"', text)
    text = PERSON_RE.sub("Person", text)
    text = PLACEHOLDER_RE.sub("<…>", text)
    return NUMBER_RE.sub("N", text)


def shared_phrases(features, definitions) -> list[tuple[str, str, list[str], bool]]:
    usage: dict[tuple[str, str], set[str]] = defaultdict(set)
    examples: dict[tuple[str, str], tuple[str, str]] = {}

    for feature in features:
        name = Path(feature.filename).stem
        steps = [step for scenario in expanded_scenarios(feature) for step in scenario.steps]
        for step in steps:
            key = (step.type, normalize(step.name))
            usage[key].add(name)
            examples.setdefault(key, (step.type, step.name))

    rows = []
    for key, files in usage.items():
        if len(files) >= 2:
            step_type, text = examples[key]
            rows.append((key[0], key[1], sorted(files), len(matching(definitions, step_type, text)) == 1))

    return sorted(rows, key=lambda r: (-len(r[2]), r[0], r[1]))


def print_summary(report: Report) -> None:
    print(f"{'category':<10}{'scenarios':>10}{'steps':>8}{'undefined':>11}{'ambiguous':>11}")
    totals = CategoryStats()
    for category in sorted(report.stats):
        s = report.stats[category]
        print(f"{category:<10}{s.scenarios:>10}{s.steps:>8}{s.undefined:>11}{s.ambiguous:>11}")
        totals.scenarios += s.scenarios
        totals.steps += s.steps
        totals.undefined += s.undefined
        totals.ambiguous += s.ambiguous
    print(f"{'total':<10}{totals.scenarios:>10}{totals.steps:>8}{totals.undefined:>11}{totals.ambiguous:>11}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--summary", action="store_true", help="print counts only")
    parser.add_argument("--feature", "-f", action="append", default=[], help="feature file stem to check, e.g. ops (repeatable)")
    parser.add_argument("--shared", action="store_true", help="list phrases used in two or more feature files")
    parser.add_argument("--kind", choices=["undefined", "ambiguous", "no-assert", "bad-param", "untyped-step"], help="show only this kind of finding")
    args = parser.parse_args()

    features = load_features(args.feature)

    if args.shared:
        for step_type, phrase, files, defined in shared_phrases(features, load_definitions()):
            mark = "ok     " if defined else "MISSING"
            print(f"{mark} {step_type:<6} [{len(files)}] {phrase}   ({', '.join(files)})")
        return 0

    definitions = load_definitions()
    report = check_steps(features, definitions)
    report.findings.extend(check_assertions())
    report.findings.extend(check_parameters(definitions))

    if not args.summary:
        for finding in report.findings:
            if args.kind and finding.kind != args.kind:
                continue
            times = f" x{finding.count}" if finding.count > 1 else ""
            detail = f"  <- {finding.detail}" if finding.detail else ""
            print(f"{finding.kind:<9} {finding.location}{times}: {finding.text}{detail}")
        print()

    print_summary(report)
    other = defaultdict(int)
    for finding in report.findings:
        if finding.kind not in ("undefined", "ambiguous"):
            other[finding.kind] += 1
    extra = "; ".join(f"{count} {kind}" for kind, count in sorted(other.items())) or "no assertion, parameter or typing findings"
    print(f"\n{len(definitions)} step definitions; {extra}")

    return 1 if report.findings else 0


if __name__ == "__main__":
    sys.exit(main())
