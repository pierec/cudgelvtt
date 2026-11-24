#!/usr/bin/env -S uv run
"""Fetch the pinned third-party sources into deps/ and check the Odin compiler."""

import argparse
import hashlib
import io
import json
import subprocess
import sys
import urllib.request
import zipfile
from pathlib import Path

ODIN_VERSION = "dev-2026-10:84bc3fc21"

SQLITE_RELEASE = "sqlite-amalgamation-3540100"
SQLITE_URL = f"https://sqlite.org/2026/{SQLITE_RELEASE}.zip"
SQLITE_SHA3_256 = "92281c86e2957f9b9305890f9ac04204caa7b677cc868dc326d942689df28e30"

ROOT = Path(__file__).resolve().parent.parent
DEPS = ROOT / "deps"
CLIENT_PACKAGE = ROOT / "client" / "package.json"


def run(*command: str, cwd: Path | None = None) -> str:
    return subprocess.run(command, cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()


def check_compiler() -> None:
    found = run("odin", "version")

    if ODIN_VERSION not in found:
        sys.exit(f"expected Odin {ODIN_VERSION}, found: {found}")


def check_client_toolchain() -> None:
    engines = json.loads(CLIENT_PACKAGE.read_text())["engines"]
    node = run("node", "--version").removeprefix("v")
    npm = run("npm", "--version")
    minimum_node = int(engines["node"].removeprefix(">="))
    npm_major = engines["npm"].removeprefix(">=").split(".")[0]

    if int(node.split(".")[0]) < minimum_node:
        sys.exit(f"expected node {engines['node']}, found: {node}")

    if npm.split(".")[0] != npm_major:
        sys.exit(f"expected npm {engines['npm']}, found: {npm}")


def fetch_sqlite() -> None:
    target = DEPS / "sqlite"

    if (target / "sqlite3.c").exists():
        return

    with urllib.request.urlopen(SQLITE_URL) as response:
        archive = response.read()

    digest = hashlib.sha3_256(archive).hexdigest()
    if digest != SQLITE_SHA3_256:
        sys.exit(f"sqlite archive hash mismatch: {digest}")

    target.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(io.BytesIO(archive)) as contents:
        for name in ("sqlite3.c", "sqlite3.h"):
            (target / name).write_bytes(contents.read(f"{SQLITE_RELEASE}/{name}"))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--server", action="store_true", help="skip the client toolchain check")
    server_only = parser.parse_args().server

    check_compiler()
    fetch_sqlite()

    if not server_only:
        check_client_toolchain()


if __name__ == "__main__":
    main()
