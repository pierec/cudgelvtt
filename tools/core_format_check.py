#!/usr/bin/env -S uv run
"""Check that the core's structs do not define the wire and storage formats ([ARCH-1], [ARCH-7]).

Two rules. Nothing in the core carries a `json:` struct tag, whatever the adapters marshal. And
no struct declared in the web or store adapters takes a core format struct as a field type: an
object, a props set, a meta, a peer, a presence update or a scale crossing a boundary does so in
the adapter's own wire or stored type, converted at the boundary. Core enums are welcome in
those fields, as they always were (`type`, `kind`); the domain vocabulary is shared, the shapes
are not. Test files are exempt.

The writer's `Pending_Change` and `Pending_State` are exempted by name: they are in-memory queue
records that nothing marshals, the meta reaching disk as `meta` columns through
`write_chamber_meta`. Serialising either would have to lift its exemption deliberately.
"""

import argparse
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT / "server" / "src"
ADAPTER_DIRS = ("web", "store")

JSON_TAG = re.compile(r"`[^`\n]*\bjson\s*:")
STRUCT_START = re.compile(r"(\w+)\s*::\s*struct\s*\{")
UNION_START = re.compile(r"(\w+)\s*::\s*union\s*\{")
FORMAT_STRUCTS = (
    "Object",
    "Props",
    "Room_Props",
    "Poi_Props",
    "Line_Props",
    "Image_Props",
    "Note_Props",
    "Frame_Props",
    "Hex_Props",
    "Chamber_Meta",
    "Peer",
    "Presence_Update",
    "Scale",
    "Vertex",
    "Label_Offset",
    "Line_End",
    "Free_End",
    "Attached_End",
    "Line_Bend",
    "Beckon_Target",
    "Beckon_Sent",
    "Snapshot",
    "Op",
    "Object_Patch",
    "Meta_Patch",
    "Effect",
    "Line_Conversion",
    "Op_Applied",
    "Applied_Op_Id",
    "Client",
)
FORMAT_FIELD = re.compile(r"\bcore\.(" + "|".join(FORMAT_STRUCTS) + r")\b")

# In-memory queue records, never marshaled; see the docstring above.
EXEMPT_STRUCTS = {"Pending_Change", "Pending_State"}


def blank_comments(source: str) -> str:
    """The source with comments blanked, offsets kept."""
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
        else:
            index += 1

    return "".join(out)


def shown(path: Path) -> str:
    return str(path.relative_to(ROOT)) if path.is_relative_to(ROOT) else str(path)


def line_of(code: str, offset: int) -> int:
    return code.count("\n", 0, offset) + 1


def core_problems(path: Path) -> list[str]:
    """A `json:` tag in the core makes its structs the wire and storage formats."""
    source = path.read_text(encoding="utf-8")
    code = blank_comments(source)

    return [
        f"{shown(path)}:{line_of(code, tag.start())}: a json tag in the core"
        for tag in JSON_TAG.finditer(code)
    ]


def body_of(code: str, open_brace: int) -> tuple[int, str]:
    """The (offset, text) inside the braces opened at `open_brace`; the text is empty if unclosed."""
    depth, index = 0, open_brace

    while index < len(code):
        if code[index] == "{":
            depth += 1
        elif code[index] == "}":
            depth -= 1
            if depth == 0:
                return open_brace + 1, code[open_brace + 1 : index]
        index += 1

    return open_brace + 1, ""


def adapter_problems(path: Path) -> list[str]:
    """A core format struct used as a field type makes it the wire or storage shape."""
    source = path.read_text(encoding="utf-8")
    code = blank_comments(source)
    problems = []

    for start in STRUCT_START.finditer(code):
        if start.group(1) in EXEMPT_STRUCTS:
            continue

        offset, body = body_of(code, start.end() - 1)
        for hit in FORMAT_FIELD.finditer(body):
            problems.append(
                f"{shown(path)}:{line_of(code, offset + hit.start())}: {start.group(1)} takes core.{hit.group(1)} as a field type"
            )

    for start in UNION_START.finditer(code):
        offset, body = body_of(code, start.end() - 1)
        for hit in FORMAT_FIELD.finditer(body):
            problems.append(
                f"{shown(path)}:{line_of(code, offset + hit.start())}: {start.group(1)} takes core.{hit.group(1)} as a variant"
            )

    alias = re.compile(r"^(\w+)\s*::\s*core\.(" + "|".join(FORMAT_STRUCTS) + r")\b", re.MULTILINE)
    for hit in alias.finditer(code):
        problems.append(
            f"{shown(path)}:{line_of(code, hit.start())}: {hit.group(1)} aliases core.{hit.group(2)}"
        )

    return problems


def check(path: Path) -> list[str]:
    if path.parent.name == "core":
        return core_problems(path)

    if path.parent.name in ADAPTER_DIRS:
        return adapter_problems(path)

    return []


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("paths", nargs="*", type=Path, help="Odin files to check instead of the server's sources")
    args = parser.parse_args()

    paths = args.paths or [path for path in SOURCES.rglob("*.odin") if not path.name.endswith("_test.odin")]
    problems = [problem for path in sorted(paths) for problem in check(path.resolve())]

    for problem in problems:
        print(problem, file=sys.stderr)

    if problems:
        print(
            "Give the boundary its own type: the core defines no wire or storage shape ([ARCH-1], [ARCH-7]).",
            file=sys.stderr,
        )
        return 1

    return 0


if __name__ == "__main__":
    sys.exit(main())
