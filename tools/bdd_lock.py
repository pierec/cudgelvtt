"""Serialize acceptance runs within one worktree."""

import fcntl
import os
import sys
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path

HELD_ENV = "CUDGEL_BDD_LOCK_HELD"
WAITING = "waiting for another acceptance run in this worktree to finish"


@contextmanager
def bdd_lock(path: Path, announce: Callable[[], None] = lambda: print(WAITING, file=sys.stderr, flush=True)) -> Iterator[None]:
    """Hold the lock at path; children see HELD_ENV and skip taking it again."""
    if os.environ.get(HELD_ENV):
        yield
        return

    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a") as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            announce()
            fcntl.flock(handle, fcntl.LOCK_EX)

        os.environ[HELD_ENV] = "1"
        try:
            yield
        finally:
            del os.environ[HELD_ENV]
