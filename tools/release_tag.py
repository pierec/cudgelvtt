#!/usr/bin/env -S uv run
"""Tag the release named by VERSION with its CHANGELOG section. Never moves a tag and never pushes."""

import argparse
import datetime
import enum
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SEMVER = re.compile(r"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-((0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(\.(0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?")
HEADING = re.compile(r"^## \[(?P<version>[^\]]+)\](?: - (?P<date>\S+))?\s*$", re.MULTILINE)
DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
LINK_REFERENCE = re.compile(r"^\[[^\]]+\]: \S+\s*$", re.MULTILINE)


class ReleaseError(Exception):
    pass


class Decision(enum.Enum):
    CREATE = "create"
    ALREADY_TAGGED = "already tagged"
    REFUSE = "refuse"


def parse_version(text: str) -> str:
    version = text.strip()

    if not SEMVER.fullmatch(version):
        raise ReleaseError(f"VERSION is not a semver release version: {version!r}")

    return version


def changelog_section(changelog: str, version: str) -> str:
    headings = list(HEADING.finditer(changelog))
    found = next((index for index, heading in enumerate(headings) if heading["version"] == version), None)

    if found is None:
        raise ReleaseError(f"CHANGELOG.md has no section for {version}")

    heading = headings[found]
    date = heading["date"] or ""

    try:
        if not DATE.fullmatch(date):
            raise ValueError(date)

        datetime.date.fromisoformat(date)
    except ValueError:
        raise ReleaseError(f"the CHANGELOG.md heading for {version} needs a date as YYYY-MM-DD: {heading[0]!r}") from None

    end = headings[found + 1].start() if found + 1 < len(headings) else len(changelog)
    body = changelog[heading.end() : end]
    references = LINK_REFERENCE.search(body)
    body = body[: references.start()] if references else body

    if not body.strip():
        raise ReleaseError(f"the CHANGELOG.md section for {version} is empty")

    return f"{heading[0].strip()}\n\n{body.strip()}\n"


def decide(tagged_commit: str | None, head: str) -> Decision:
    if tagged_commit is None:
        return Decision.CREATE

    if tagged_commit == head:
        return Decision.ALREADY_TAGGED

    return Decision.REFUSE


def tag_message(version: str, section: str) -> str:
    return f"cudgelvtt {version}\n\n{section}"


def git(root: Path, *args: str, stdin: str | None = None, check: bool = True) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(["git", *args], cwd=root, input=stdin, capture_output=True, text=True)

    if check and result.returncode != 0:
        raise ReleaseError(f"git {' '.join(args)} failed: {result.stderr.strip()}")

    return result


def tagged_commit(root: Path, tag: str) -> str | None:
    result = git(root, "rev-parse", "-q", "--verify", f"refs/tags/{tag}^{{commit}}", check=False)
    return result.stdout.strip() if result.returncode == 0 else None


def release(root: Path) -> str:
    version = parse_version(read(root / "VERSION"))
    section = changelog_section(read(root / "CHANGELOG.md"), version)
    tag = f"v{version}"
    head = git(root, "rev-parse", "HEAD").stdout.strip()

    match decide(tagged_commit(root, tag), head):
        case Decision.ALREADY_TAGGED:
            return f"{tag} already tags HEAD; nothing to do."

        case Decision.REFUSE:
            raise ReleaseError(f"{tag} already tags another commit; bump VERSION rather than moving the tag")

        case Decision.CREATE:
            if git(root, "status", "--porcelain").stdout.strip():
                raise ReleaseError("the working tree has uncommitted changes; commit the release first")

            git(root, "tag", "--annotate", "--cleanup=verbatim", "--file=-", tag, head, stdin=tag_message(version, section))
            return f"Tagged {head[:12]} as {tag}. Publish it with:\n\n    git push origin {tag}"


def check(root: Path) -> str:
    version = parse_version(read(root / "VERSION"))
    section = changelog_section(read(root / "CHANGELOG.md"), version)

    if tagged_commit(root, f"v{version}") is not None:
        raise ReleaseError(f"v{version} is already released; choose a higher version")

    return section


def read(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except FileNotFoundError:
        raise ReleaseError(f"{path.name} is missing") from None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT, help="the repository to tag (default: this one)")
    parser.add_argument("--check", action="store_true", help="print the section the release would be tagged with, and tag nothing")
    options = parser.parse_args()

    try:
        print(check(options.root) if options.check else release(options.root))
    except ReleaseError as error:
        print(f"release_tag: {error}", file=sys.stderr)
        return 1

    return 0


if __name__ == "__main__":
    sys.exit(main())
