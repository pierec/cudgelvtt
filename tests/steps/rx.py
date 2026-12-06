"""Regex fragments for step patterns.

pytest-bdd binds the first matching definition, so every pattern built here is a full,
anchored match. Compose a pattern from a readable template and named fragments:

    @when(rx("{who} adds a note {nick} at {at}", who=WHO(), nick=QUOTED("nick"), at=POINT()))
    def _(vtt, who, nick, x, y): ...

Fragments cast their groups (`NUM` -> float, `INT` -> int); optional groups that did not
match arrive as None.
"""

import re
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from pytest_bdd import parsers

NUMBER = r"-?\d+(?:\.\d+)?"
COORDINATE = rf"\({NUMBER}, {NUMBER}\)"
CAST = ("Alice", "Bob", "Carol", "Dave", "Erin")


@dataclass(frozen=True)
class Fragment:
    regex: str
    casts: dict[str, Callable[[str], Any]] = field(default_factory=dict)


def QUOTED(group: str = "name") -> Fragment:
    return Fragment(rf'"(?P<{group}>[^"]*)"')


def number(text: str) -> int | float:
    return int(text) if re.fullmatch(r"-?\d+", text) else float(text)


def NUM(group: str = "n") -> Fragment:
    return Fragment(rf"(?P<{group}>{NUMBER})", {group: number})


def INT(group: str = "n") -> Fragment:
    return Fragment(rf"(?P<{group}>-?\d+)", {group: int})


def POINT(gx: str = "x", gy: str = "y") -> Fragment:
    return Fragment(rf"\((?P<{gx}>{NUMBER}), (?P<{gy}>{NUMBER})\)", {gx: number, gy: number})


def SIZE(gw: str = "w", gh: str = "h") -> Fragment:
    return Fragment(rf"(?P<{gw}>{NUMBER}) by (?P<{gh}>{NUMBER})", {gw: number, gh: number})


def WHO(group: str = "who") -> Fragment:
    return Fragment(rf"(?P<{group}>{'|'.join(CAST)})")


def OWNER(group: str = "owner") -> Fragment:
    """Whose: `her`, `his`, or a cast member's possessive such as `Alice's`."""
    return Fragment(rf"(?P<{group}>her|his|(?:{'|'.join(CAST)})'s)")


def owner_of(who: str, owner: str) -> str:
    """The cast member an OWNER names, `who` for a pronoun."""
    return who if owner in ("her", "his") else owner.removesuffix("'s")


def ENUM(group: str, *choices: str) -> Fragment:
    return Fragment(rf"(?P<{group}>{'|'.join(re.escape(c) for c in choices)})")


def OBJECT_WORD(group: str, *choices: str) -> Fragment:
    """An ENUM of tool or kind names where Gherkin says `POI` and the seam says `poi`."""
    spoken = ["POI" if c == "poi" else c for c in choices]
    return Fragment(ENUM(group, *spoken).regex, {group: str.lower})


def NAMES(group: str = "names") -> Fragment:
    """A cast list: `Alice`, `Alice and Bob`, `Alice, Bob, and Carol`."""
    person = "|".join(CAST)
    return Fragment(rf"(?P<{group}>(?:{person})(?:(?:, and |, | and )(?:{person}))*)")


CODE_POINT = re.compile(r"U\+([0-9A-F]{4,6})")
# A list of code points such as `U+0009, U+007F and U+2028`, cast to the text they spell.
CHARACTERS = Fragment(
    r"(?P<characters>U\+[0-9A-F]{4,6}(?:(?:, | and )U\+[0-9A-F]{4,6})*)",
    {"characters": lambda listed: "".join(chr(int(digits, 16)) for digits in CODE_POINT.findall(listed))},
)


def S() -> Fragment:
    """An optional plural suffix."""
    return Fragment("s?")


def OPT(prefix: str, fragment: Fragment) -> Fragment:
    """An optional clause: `prefix` literal text followed by `fragment`."""
    return Fragment(rf"(?:{re.escape(prefix)}{fragment.regex})?", fragment.casts)


def END(prefix: str) -> Fragment:
    """A line end: a world point `(x, y)` (Free) or a quoted nickname (Attached)."""
    regex = rf'(?:\((?P<{prefix}_x>{NUMBER}), (?P<{prefix}_y>{NUMBER})\)|"(?P<{prefix}_nick>[^"]*)")'
    return Fragment(regex, {f"{prefix}_x": number, f"{prefix}_y": number})


def VERTICES(group: str = "vertices") -> Fragment:
    """Space-separated points: `(0, 0) (1, 0) (0.5, 1)`."""
    return Fragment(rf"(?P<{group}>{COORDINATE}(?: {COORDINATE})*)")


def CLICKED(group: str = "clicked") -> Fragment:
    """A spoken list of points: `(1, 1) and (2, 2)`, `(1, 1), (2, 2), and (3, 3)`."""
    return Fragment(rf"(?P<{group}>{COORDINATE}(?:(?:, and |, | and ){COORDINATE})*)")


def parse_points(text: str) -> list[tuple[float, float]]:
    return [(float(x), float(y)) for x, y in re.findall(rf"\(({NUMBER}), ({NUMBER})\)", text)]


def COMPOSITE(group: str, template: str, build: Callable[[dict[str, Any]], Any], **fragments: Fragment) -> Fragment:
    """A run of text captured whole as `group` and cast by `build` from the named groups of `template`."""
    inner = rx(template, **fragments)
    return Fragment(rf"(?P<{group}>{inner.regex.pattern})", {group: lambda text: build(inner.parse_arguments(text) or {})})


def split_names(names: str) -> list[str]:
    return re.findall("|".join(CAST), names)


class Pattern(parsers.re):
    """An anchored regex step parser that casts its arguments and reads as its template."""

    def __init__(self, template: str, regex: str, casts: dict[str, Callable[[str], Any]]) -> None:
        super().__init__(regex)
        self.name = template
        self.casts = casts

    def parse_arguments(self, name: str) -> dict[str, Any] | None:
        arguments = super().parse_arguments(name)
        if arguments is None:
            return None
        return {
            key: (self.casts[key](value) if value is not None and key in self.casts else value)
            for key, value in arguments.items()
        }


def rx(template: str, **fragments: Fragment) -> Pattern:
    """Build a step pattern from `template`, whose `{key}` slots are filled by `fragments[key]`."""
    casts: dict[str, Callable[[str], Any]] = {}
    pieces: list[str] = []

    for part in re.split(r"(\{\w+\})", template):
        slot = re.fullmatch(r"\{(\w+)\}", part)
        if slot is None:
            pieces.append(re.escape(part))
            continue
        fragment = fragments[slot.group(1)]
        pieces.append(fragment.regex)
        casts.update(fragment.casts)

    return Pattern(template, "".join(pieces), casts)
