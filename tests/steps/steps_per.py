"""Step definitions: per."""

import hashlib
import shutil
import sqlite3
import threading
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import httpx2
import pytest
from pytest_bdd import given, then, when

from steps import images
from steps import objects as objs
from steps.harness import ServerProcess, expect_eventually
from steps.members import Member
from steps.rx import ENUM, INT, NUM, QUOTED, WHO, rx
from steps.server_log import CHAMBER_OPS_LOST, CHAMBER_STATE_WRITE_FAILED, CHAMBER_UPGRADED, CHAMBER_UPGRADE_FAILED, LOG_WAIT_SECONDS, OP_LOG_TRUNCATED, expect_logged, expect_logged_entry, expect_not_logged, wait_for_logged, with_fields
from steps.steps_common import CHAMBER_DATABASE, DATABASE_LOCK_SECONDS, expect_snapshot_object, upload_recorded
from steps.vtt import Vtt

KILL_AFTER_ACKNOWLEDGED = 5
LOAD_SECONDS = 10.0
BACKUP_DIRECTORY = "backup"


class NotesUnderLoad:
    """Notes posted by one background writer until the server dies; only acknowledged ones are recorded."""

    def __init__(self, member: Member) -> None:
        self.member = member
        self.acknowledged: dict[int, str] = {}
        self._stopped = threading.Event()
        self._thread = threading.Thread(target=self._write, daemon=True)

    def _write(self) -> None:
        index = 0
        while not self._stopped.is_set():
            note = objs.note(x=index, y=0)
            index += 1
            try:
                reply = self.member.post_op(objs.add_op(note))
            except (httpx2.HTTPError, OSError):
                return
            if reply.status == 200 and reply.seq is not None:
                self.acknowledged[reply.seq] = note["id"]

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        self._stopped.set()
        self._thread.join(timeout=LOAD_SECONDS)


@pytest.fixture
def load() -> dict[str, NotesUnderLoad]:
    return {}


@pytest.fixture
def backup_path(server: ServerProcess) -> Path:
    return server.workdir.parent / BACKUP_DIRECTORY


@then(rx("the data directory contains {prefix} followed by the chamber id", prefix=QUOTED("prefix")))
def _(vtt: Vtt, prefix: str):
    expected = vtt.server.data_dir / f"{prefix}{vtt.current_chamber.id}"
    expect_eventually(lambda: expected.is_dir(), 2.0, f"{expected} existing")


def remove_chamber_directory(vtt: Vtt) -> None:
    directory = vtt.server.data_dir / "chambers" / vtt.current_chamber.id
    assert directory.is_dir(), f"{directory} does not exist before removal"
    shutil.rmtree(directory)
    assert not directory.exists()


@when("the chamber's directory is removed")
def _(vtt: Vtt):
    remove_chamber_directory(vtt)


@given("the chamber's directory has been removed")
def _(vtt: Vtt):
    remove_chamber_directory(vtt)


def resubmit_after_restart(vtt: Vtt, who: str, seq: int) -> None:
    member = vtt.member(who)
    op = next(
        (event.data["op"] for connection in member.connections for event in connection.events_named("op") if event.data["seq"] == seq),
        None,
    )
    assert op is not None, f"{who} never received the op with seq {seq}"
    assert "op_id" in op, f"the op event does not carry its op_id: {op}"
    vtt.server.restart()
    vtt.post_op(who, {key: op[key] for key in ("op_id", "type", "object")})


@when("Alice resubmits the first op after the server restarts")
def _(vtt: Vtt):
    resubmit_after_restart(vtt, "Alice", 1)


@when(rx("{who} resubmits the op with seq {seq} after the server restarts", who=WHO(), seq=INT("seq")))
def _(vtt: Vtt, who: str, seq: int):
    resubmit_after_restart(vtt, who, seq)


@when("Alice adds notes while the server is killed with SIGKILL")
def _(vtt: Vtt, load: dict[str, NotesUnderLoad]):
    writer = NotesUnderLoad(vtt.member("Alice"))
    load["alice"] = writer
    writer.start()
    expect_eventually(lambda: len(writer.acknowledged) >= KILL_AFTER_ACKNOWLEDGED, LOAD_SECONDS, "acknowledged ops before the kill")
    vtt.server.kill()
    writer.stop()


@then("Alice's snapshot has one note for each seq up to its snapshot seq")
def _(vtt: Vtt, load: dict[str, NotesUnderLoad]):
    snapshot = vtt.member("Alice").snapshot
    acknowledged = load["alice"].acknowledged
    notes = [o for o in snapshot["objects"] if o["kind"] == "note"]
    ids = {o["id"] for o in notes}

    assert acknowledged, "no op was acknowledged before the kill"
    assert len(notes) == len(ids) == snapshot["seq"], f"{len(notes)} notes for snapshot seq {snapshot['seq']}"


@when(rx("{who} uploads a PNG", who=WHO()))
def _(vtt: Vtt, who: str):
    reply = upload_recorded(vtt, who, images.png(4, 4))
    assert reply.status == 201, f"upload failed: {reply.status} {reply.text}"


@then(rx("the file name is the SHA-256 of the bytes with extension {extension}", extension=QUOTED("extension")))
def _(vtt: Vtt, extension: str):
    assert vtt.last_upload is not None, "no upload has been made"
    digest = hashlib.sha256(vtt.last_upload["bytes"]).hexdigest()
    file = str(vtt.last_upload["reply"].json.get("file"))
    stem, _, actual_extension = file.rpartition(".")
    assert stem.lower() == digest and actual_extension == extension, f"file name is {file!r}, expected {digest}.{extension}"


@then("both uploads return the same file")
def _(vtt: Vtt):
    upload: dict[str, Any] | None = vtt.last_upload
    assert upload is not None and "again" in upload, "the PNG was not uploaded twice"
    first, again = upload["reply"], upload["again"]
    assert again.status in (200, 201), f"second upload failed: {again.status} {again.text}"
    assert first.json.get("file"), f"first upload returned no file: {first.text}"
    assert first.json["file"] == again.json.get("file"), f"files differ: {first.json['file']} vs {again.json.get('file')}"


@when("the data directory is copied to a new location")
def _(vtt: Vtt, backup_path: Path):
    assert not vtt.server.running, "the data directory must be copied while the server is stopped"
    assert vtt.server.data_dir.is_dir(), f"{vtt.server.data_dir} does not exist"
    shutil.copytree(vtt.server.data_dir, backup_path)
    shutil.rmtree(vtt.server.data_dir)


@when("a new server is started on the copy")
def _(vtt: Vtt, backup_path: Path):
    assert backup_path.is_dir(), "no copy of the data directory exists"
    vtt.server.configure("data_dir", backup_path)
    vtt.server.start()


@pytest.fixture
def database_locks() -> Iterator[list[sqlite3.Connection]]:
    connections: list[sqlite3.Connection] = []
    yield connections
    for connection in connections:
        connection.close()


@given("another process holds a write lock on the chamber's database")
def _(vtt: Vtt, database_locks: list[sqlite3.Connection]):
    path = vtt.server.data_dir / "chambers" / vtt.current_chamber.id / CHAMBER_DATABASE
    assert path.is_file(), f"{path} does not exist"
    connection = sqlite3.connect(path, timeout=0, isolation_level=None)
    database_locks.append(connection)
    connection.execute("BEGIN EXCLUSIVE")


@then(rx("the server process exits with a non-zero status within {seconds} seconds", seconds=NUM("seconds")))
def _(vtt: Vtt, seconds: float):
    status = vtt.server.wait_for_exit(seconds)
    assert status is not None, f"server still running after {seconds} seconds\n{vtt.server.output}"
    assert status > 0, f"server exit status is {status}\n{vtt.server.output}"


@then(rx("the server reports at error {count} {ops} lost from the chamber within {seconds} seconds", count=INT("count"), ops=ENUM("ops", "op", "ops"), seconds=NUM("seconds")))
def _(vtt: Vtt, count: int, ops: str, seconds: float):
    log = vtt.server.log
    fields = wait_for_logged(log, CHAMBER_OPS_LOST, with_fields({"id": vtt.current_chamber.id}), seconds, vtt.log_mark)
    assert fields is not None, f"no lost ops reported for the chamber within {seconds} seconds:\n{log.text()}"
    assert fields.get("level") == "error", f"the lost ops are reported at {fields.get('level')!r}, expected error: {fields}"
    assert fields.get("count") == str(count), f"{fields.get('count')} ops are reported lost, expected {count}: {fields}"


@when("the chamber's full state has been refused")
def _(vtt: Vtt):
    """The server has tried to write the chamber's full state ([PER-2c]) since the first `When`, and storage refused it."""
    expect_logged(vtt.server.log, CHAMBER_STATE_WRITE_FAILED, vtt.current_chamber.id, LOG_WAIT_SECONDS, vtt.log_mark)


@given("the chamber's op log has been truncated")
def _(vtt: Vtt):
    expect_logged(vtt.server.log, OP_LOG_TRUNCATED, vtt.current_chamber.id, LOG_WAIT_SECONDS, 0)


@then(rx("{count} {ops} removed from the chamber's op log", count=INT("count"), ops=ENUM("ops", "op is", "ops are")))
def _(vtt: Vtt, count: int, ops: str):
    """One truncation line since the first `When` carries the count: the rows one write's truncation deleted."""
    expect_logged_entry(vtt.server.log, OP_LOG_TRUNCATED, None, vtt.log_mark, id=vtt.current_chamber.id, count=str(count))


@then("the chamber's op log is not truncated")
def _(vtt: Vtt):
    expect_not_logged(vtt.server.log, OP_LOG_TRUNCATED, vtt.current_chamber.id, 0)


@then(rx("{who}'s snapshot has {nick} labelled {label}", who=WHO(), nick=QUOTED("nick"), label=QUOTED("label")))
def _(vtt: Vtt, who: str, nick: str, label: str):
    object_id = vtt.objects.id_of(nick)
    found = next((o for o in vtt.member(who).snapshot["objects"] if o["id"] == object_id), None)
    assert found is not None, f"{who}'s snapshot has no {nick!r}"
    assert found["props"].get("label") == label, f"{nick!r} is labelled {found['props'].get('label')!r}, expected {label!r}"


@then(rx("{who}'s snapshot has {nick} with shape {shape}", who=WHO(), nick=QUOTED("nick"), shape=QUOTED("shape")))
def _(vtt: Vtt, who: str, nick: str, shape: str):
    found = expect_snapshot_object(vtt, who, nick).get("props", {}).get("shape")
    assert found == shape, f"{who}'s snapshot has {nick!r} with shape {found!r}, expected {shape!r}"


# --- Chamber database upgrades ([PER-8] to [PER-8c], ADR 0079) ---

OLDER_FORMAT = 9
NEWER_FORMAT = 12


@pytest.fixture
def upgrade_chambers() -> dict[str, Any]:
    """Chambers a scenario seeded in a chosen stored format, by the name its steps use."""
    return {}


def chamber_database_path(vtt: Vtt, chamber_id: str) -> Path:
    return vtt.server.data_dir / "chambers" / chamber_id / CHAMBER_DATABASE


def rewrite_chamber_database(path: Path, statements: list[str]) -> None:
    """Run `statements` on the database at `path` in one transaction, from another process."""
    assert path.is_file(), f"{path} does not exist"
    database = sqlite3.connect(path, timeout=DATABASE_LOCK_SECONDS, isolation_level=None)
    try:
        database.execute("BEGIN IMMEDIATE")
        for statement in statements:
            database.execute(statement)
        database.execute("COMMIT")
    finally:
        database.close()


def return_to_older_format(path: Path) -> None:
    """Leave the database as the older released format left it: no op-log size column or total, no scale rows, stamp 9."""
    database = sqlite3.connect(path, timeout=DATABASE_LOCK_SECONDS, isolation_level=None)
    try:
        columns = [row[1] for row in database.execute("PRAGMA table_info(ops)")]
        database.execute("BEGIN IMMEDIATE")
        if "size" in columns:
            database.execute("ALTER TABLE ops DROP COLUMN size")
        database.execute("DELETE FROM meta WHERE key IN ('op_log_bytes', 'op_log_bytes_seq', 'square_scale', 'hex_scale')")
        database.execute(f"PRAGMA user_version = {OLDER_FORMAT}")
        database.execute("COMMIT")
    finally:
        database.close()


def stamp_format(path: Path, version: int) -> None:
    assert 0 <= version <= 9999, f"stamp {version} is not a format version"
    rewrite_chamber_database(path, [f"PRAGMA user_version = {version}"])


def force_upgrade_failure(path: Path) -> None:
    """Make every upgrade of this database fail midway: a trigger refuses every insert into `meta`,
    so filling in a missing scale row fails after earlier steps (such as the size-column ALTER) have
    run. The upgrade's transaction must roll all of it back."""
    rewrite_chamber_database(
        path,
        [
            "CREATE TRIGGER IF NOT EXISTS test_upgrade_fails BEFORE INSERT ON meta BEGIN SELECT RAISE(ABORT, 'the test refuses this upgrade'); END",
        ],
    )


def seed_two_chambers(vtt: Vtt) -> tuple[Any, Any]:
    """Create two chambers holding one note each, stop the server (which writes both), and return them in creation order."""
    first = vtt.create_chamber("Keep")
    assert first.status == 201, f"chamber creation failed: {first.status} {first.text}"
    healthy = vtt.current_chamber
    vtt.joined("Alice")
    reply = vtt.add_object("Alice", "Kept", objs.note(x=1, y=2))
    assert reply.status == 200, f"seeding the first chamber failed: {reply.status} {reply.text}"

    second = vtt.create_chamber("Other")
    assert second.status == 201, f"chamber creation failed: {second.status} {second.text}"
    other = vtt.current_chamber
    vtt.joined("Bob")
    reply = vtt.add_object("Bob", "Doomed", objs.note(x=3, y=4))
    assert reply.status == 200, f"seeding the second chamber failed: {reply.status} {reply.text}"

    assert vtt.server.stop() is not None, f"graceful shutdown hung and needed SIGKILL:\n{vtt.server.output}"
    return healthy, other


@given("a healthy older chamber and an older chamber whose upgrade fails")
def _(vtt: Vtt, upgrade_chambers: dict[str, Any]):
    healthy, failed = seed_two_chambers(vtt)
    return_to_older_format(chamber_database_path(vtt, healthy.id))
    failed_path = chamber_database_path(vtt, failed.id)
    return_to_older_format(failed_path)
    force_upgrade_failure(failed_path)
    upgrade_chambers["failed"] = failed

    vtt.chamber = healthy
    vtt.server.start()


@given("a newer chamber and a chamber without a format stamp")
def _(vtt: Vtt, upgrade_chambers: dict[str, Any]):
    newer, unstamped = seed_two_chambers(vtt)
    stamp_format(chamber_database_path(vtt, newer.id), NEWER_FORMAT)
    stamp_format(chamber_database_path(vtt, unstamped.id), 0)
    upgrade_chambers["newer"] = newer
    upgrade_chambers["unstamped"] = unstamped

    vtt.chamber = newer
    vtt.server.start()


@when("the chamber's database is returned to the older format")
def _(vtt: Vtt):
    assert not vtt.server.running, "the database must be returned to the older format while the server is stopped"
    return_to_older_format(chamber_database_path(vtt, vtt.current_chamber.id))


@when("the chamber's older database is set aside")
def _(vtt: Vtt, upgrade_chambers: dict[str, Any]):
    assert not vtt.server.running, "the database must be set aside while the server is stopped"
    chamber_id = vtt.current_chamber.id
    aside = vtt.server.workdir / "set-aside-chamber"
    assert not aside.exists(), f"{aside} already exists"
    return_to_older_format(chamber_database_path(vtt, chamber_id))
    shutil.copytree(vtt.server.data_dir / "chambers" / chamber_id, aside)
    shutil.rmtree(vtt.server.data_dir / "chambers" / chamber_id)
    upgrade_chambers["aside"] = aside


@when("the set-aside chamber is put back")
def _(vtt: Vtt, upgrade_chambers: dict[str, Any]):
    aside: Path = upgrade_chambers["aside"]
    assert aside.is_dir(), f"{aside} does not exist"
    destination = vtt.server.data_dir / "chambers" / vtt.current_chamber.id
    assert not destination.exists(), f"{destination} already exists"
    shutil.copytree(aside, destination)


@when(rx("a visitor requests the {which} chamber's page", which=ENUM("which", "failed", "newer", "unstamped")))
def _(vtt: Vtt, upgrade_chambers: dict[str, Any], which: str):
    vtt.visitor.get(upgrade_chambers[which].path)


@then("the chamber's upgrade is logged")
def _(vtt: Vtt):
    expect_logged_entry(vtt.server.log, CHAMBER_UPGRADED, None, 0, id=vtt.current_chamber.id)


@then("the failed chamber's upgrade failure is logged")
def _(vtt: Vtt, upgrade_chambers: dict[str, Any]):
    failed = upgrade_chambers["failed"]
    expect_logged_entry(vtt.server.log, CHAMBER_UPGRADE_FAILED, None, 0, id=failed.id)
