import fcntl
import os
import threading
from pathlib import Path

import pytest

from bdd_lock import HELD_ENV, bdd_lock


@pytest.fixture(autouse=True)
def unheld(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(HELD_ENV, raising=False)


def test_second_acquirer_waits_for_release(tmp_path: Path) -> None:
    lock = tmp_path / "out" / ".bdd.lock"
    acquired = threading.Event()

    def contender() -> None:
        with open(lock, "a") as handle:
            fcntl.flock(handle, fcntl.LOCK_EX)
            acquired.set()

    with bdd_lock(lock):
        thread = threading.Thread(target=contender)
        thread.start()
        assert not acquired.wait(0.3)

    thread.join(timeout=5)
    assert acquired.is_set()


def test_waiting_run_is_announced(tmp_path: Path) -> None:
    lock = tmp_path / ".bdd.lock"
    messages: list[str] = []
    holder = open(lock, "a")
    fcntl.flock(holder, fcntl.LOCK_EX)
    release = threading.Timer(0.3, lambda: (fcntl.flock(holder, fcntl.LOCK_UN), holder.close()))
    release.start()

    with bdd_lock(lock, announce=lambda: messages.append("waiting")):
        pass

    release.join()
    assert messages == ["waiting"]


def test_lock_marks_children_and_clears_afterwards(tmp_path: Path) -> None:
    with bdd_lock(tmp_path / ".bdd.lock"):
        assert os.environ[HELD_ENV] == "1"

    assert HELD_ENV not in os.environ


def test_nested_acquire_does_not_block(tmp_path: Path) -> None:
    lock = tmp_path / ".bdd.lock"

    with bdd_lock(lock):
        with bdd_lock(lock):
            pass

        assert os.environ[HELD_ENV] == "1"
