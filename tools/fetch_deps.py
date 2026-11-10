#!/usr/bin/env -S uv run
"""Fetch the pinned third-party sources into deps/ and check the Odin compiler."""

import hashlib
import io
import subprocess
import sys
import urllib.request
import zipfile
from pathlib import Path

ODIN_VERSION = "dev-2026-10:84bc3fc21"

ODIN_HTTP_REPO = "https://github.com/laytan/odin-http.git"
ODIN_HTTP_COMMIT = "fac113fbd828aad3d71479a534b5de4358b6a07b"

SQLITE_RELEASE = "sqlite-amalgamation-3540100"
SQLITE_URL = f"https://sqlite.org/2026/{SQLITE_RELEASE}.zip"
SQLITE_SHA3_256 = "92281c86e2957f9b9305890f9ac04204caa7b677cc868dc326d942689df28e30"

ROOT = Path(__file__).resolve().parent.parent
DEPS = ROOT / "deps"
ODIN_HTTP_PATCHES = ROOT / "patches" / "odin-http"
ODIN_HTTP_STAMP = DEPS / "odin-http.stamp"


def run(*command: str, cwd: Path | None = None) -> str:
    return subprocess.run(command, cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()


def check_compiler() -> None:
    found = run("odin", "version")

    if ODIN_VERSION not in found:
        sys.exit(f"expected Odin {ODIN_VERSION}, found: {found}")


def fetch_odin_http() -> None:
    target = DEPS / "odin-http"
    ODIN_HTTP_STAMP.unlink(missing_ok=True)

    if not target.exists():
        run("git", "clone", "--quiet", ODIN_HTTP_REPO, str(target))

    run("git", "reset", "--quiet", "--hard", cwd=target)
    run("git", "clean", "--quiet", "-fd", cwd=target)

    if run("git", "rev-parse", "HEAD", cwd=target) != ODIN_HTTP_COMMIT:
        run("git", "fetch", "--quiet", "origin", cwd=target)
        run("git", "checkout", "--quiet", ODIN_HTTP_COMMIT, cwd=target)

    patches = sorted(ODIN_HTTP_PATCHES.glob("*.patch"))
    apply_patches(target, patches)

    ODIN_HTTP_STAMP.write_text("".join(f"{line}\n" for line in [ODIN_HTTP_COMMIT, *(patch.name for patch in patches)]))


def apply_patches(target: Path, patches: list[Path]) -> None:
    for patch in patches:
        applied = subprocess.run(["git", "apply", str(patch)], cwd=target, capture_output=True, text=True)

        if applied.returncode != 0:
            sys.exit(f"{patch.relative_to(ROOT)} does not apply to odin-http {ODIN_HTTP_COMMIT}:\n{applied.stderr}")


def fetch_sqlite() -> None:
    target = DEPS / "sqlite"

    if (target / "sqlite3.c").exists():
        return

    with urllib.request.urlopen(SQLITE_URL) as response:
        archive = response.read()

    digest = hashlib.sha3_256(archive).hexdigest()
    if digest != SQLITE_SHA3_256:
        sys.exit(f"sqlite archive hash mismatch: {digest}")

    target.mkdir(parents=True)
    with zipfile.ZipFile(io.BytesIO(archive)) as contents:
        for name in ("sqlite3.c", "sqlite3.h"):
            (target / name).write_bytes(contents.read(f"{SQLITE_RELEASE}/{name}"))


def main() -> None:
    check_compiler()
    fetch_odin_http()
    fetch_sqlite()


if __name__ == "__main__":
    main()
