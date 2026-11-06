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


def ENUM(group: str, *choices: str) -> Fragment:
    return Fragment(rf"(?P<{group}>{'|'.join(re.escape(c) for c in choices)})")


def NAMES(group: str = "names") -> Fragment:
    """A cast list: `Alice`, `Alice and Bob`, `Alice, Bob, and Carol`."""
    person = "|".join(CAST)
    return Fragment(rf"(?P<{group}>(?:{person})(?:(?:, and |, | and )(?:{person}))*)")


def S() -> Fragment:
    """An optional plural suffix."""
    return Fragment("s?")


def OPT(prefix: str, fragment: Fragment) -> Fragment:
    """An optional clause: `prefix` literal text followed by `fragment`."""
    return Fragment(rf"(?:{re.escape(prefix)}{fragment.regex})?", fragment.casts)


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
