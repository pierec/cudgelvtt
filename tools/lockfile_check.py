#!/usr/bin/env -S uv run
"""Fail when the client lockfile admits a package from outside the npm registry, without integrity, or with an install script."""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOCKFILE = ROOT / "client" / "package-lock.json"

REGISTRY_PREFIX = "https://registry.npmjs.org/"
INSTALL_SCRIPT_ALLOWLIST = frozenset({"node_modules/fsevents"})


def problems(lockfile: dict[str, dict]) -> list[str]:
    found: list[str] = []

    for path, entry in lockfile.get("packages", {}).items():
        if path == "":
            continue

        if entry.get("link"):
            found.append(f"{path}: is a link")
            continue

        resolved = entry.get("resolved", "")
        if not resolved.startswith(REGISTRY_PREFIX):
            found.append(f"{path}: resolved from {resolved or 'nowhere'}, not {REGISTRY_PREFIX}")

        if not entry.get("integrity"):
            found.append(f"{path}: has no integrity")

        if entry.get("hasInstallScript") and path not in INSTALL_SCRIPT_ALLOWLIST:
            found.append(f"{path}: has an install script")

    return found


def main() -> int:
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else LOCKFILE
    found = problems(json.loads(path.read_text()))

    for line in found:
        print(f"lockfile: {line}", file=sys.stderr)

    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main())
