"""The scenario context: one server, one current chamber, named members, nicknamed objects."""

from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any

from steps import objects as objs
from steps.harness import ServerProcess, expect_eventually
from steps.members import ChamberAccess, Member, Reply, StreamConnection
from steps.metrics import Exposition, MetricsReply, snapshot
from steps.raw_connection import RawConnection

if TYPE_CHECKING:
    from steps.chamber import Chamber

JSON = dict[str, Any]

VISITOR = "visitor"
HELPER = "Helper"
DEFAULT_CHAMBER_NAME = "Keep"
ECHO_SECONDS = 5.0


class ObjectRegistry:
    """Maps quoted nicknames to generated object ids and to the last known object."""

    def __init__(self) -> None:
        self._ids: dict[str, str] = {}
        self.known: dict[str, JSON] = {}
        self.deleted: set[str] = set()

    def id_of(self, nick: str) -> str:
        if nick not in self._ids:
            self._ids[nick] = objs.new_id()
        return self._ids[nick]

    def adopt(self, nick: str, object_id: str) -> None:
        """Attach a nickname to an object the browser created."""
        self._ids[nick] = object_id

    def nick_of(self, object_id: str) -> str | None:
        return next((nick for nick, known_id in self._ids.items() if known_id == object_id), None)

    def object(self, nick: str) -> JSON:
        assert nick in self.known, f"no object {nick!r} has been added in this scenario"
        return self.known[nick]

    def kind_of(self, nick: str) -> str:
        return self.object(nick)["kind"]

    def update_of(self, nick: str, patch: JSON) -> JSON:
        """An `update` of the nicknamed object, naming its kind ([OPS-3c])."""
        return objs.update_op(self.id_of(nick), self.kind_of(nick), patch)

    def remember(self, nick: str, obj: JSON) -> None:
        self._ids[nick] = obj["id"]
        self.known[nick] = obj
        self.deleted.discard(nick)

    def note_op(self, op: JSON) -> None:
        """Track the expected effect of an applied op on the nicknamed objects."""
        if op["type"] == "batch":
            for inner in op["ops"]:
                self.note_op(inner)
        elif op["type"] == "add":
            nick = self.nick_of(op["object"]["id"])
            if nick is not None:
                self.remember(nick, objs.apply_to_known({}, op) or {})
        elif op["type"] == "update":
            nick = self.nick_of(op["id"])
            if nick in self.known:
                self.known[nick] = objs.apply_to_known(self.known[nick], op) or self.known[nick]
        elif op["type"] == "delete":
            nick = self.nick_of(op["id"])
            if nick is not None:
                self.deleted.add(nick)


@dataclass(frozen=True)
class PostedOp:
    """An op a member posted over HTTP and the server's answer."""

    who: str
    op: JSON
    reply: Reply

    @property
    def seq(self) -> int | None:
        """The seq it applied with, or None when it was refused or a no-op."""
        return self.reply.seq if self.reply.status == 200 else None


class Vtt:
    """Everything a scenario's steps share. Create it with a lazily started `ServerProcess`."""

    def __init__(self, server: ServerProcess) -> None:
        self.server = server
        self.members: dict[str, Member] = {}
        self.chambers: list[ChamberAccess] = []
        self.chamber: ChamberAccess | None = None
        self.objects = ObjectRegistry()
        self.last_reply: Reply | None = None
        self.replies: list[Reply] = []
        self.op_replies: list[Reply] = []
        self.posted_ops: list[PostedOp] = []
        self.last_upload: JSON | None = None
        self.held_assets: dict[str, Reply] = {}
        self.last_page: Reply | None = None
        self.chamber_pages: dict[str, "Chamber"] = {}
        self.clipboard_cleared = False
        self._marked = False
        self._log_mark = 0
        self._metrics_mark: Exposition | None = None
        self._metrics_mark_problem = "the server was not running when the first When step began"
        self.metrics_reply: MetricsReply | None = None
        self.raw_connections: list[RawConnection] = []

    @property
    def workdir(self) -> Path:
        return self.server.workdir

    def member(self, name: str) -> Member:
        if name not in self.members:
            self.members[name] = Member(name, lambda: self.server.base, self.note_reply)
        return self.members[name]

    @property
    def visitor(self) -> Member:
        return self.member(VISITOR)

    @property
    def helper(self) -> Member:
        """A member who is joined but never connected: seeds objects and plays "another member"."""
        helper = self.member(HELPER)
        if helper.chamber != self.chamber:
            self.join(HELPER)
        return helper

    def note_reply(self, reply: Reply) -> None:
        self.last_reply = reply
        self.replies.append(reply)

    @property
    def reply(self) -> Reply:
        assert self.last_reply is not None, "no request has been made yet"
        return self.last_reply

    @property
    def current_chamber(self) -> ChamberAccess:
        assert self.chamber is not None, "no chamber exists yet"
        return self.chamber

    def create_chamber(self, name: str | None = DEFAULT_CHAMBER_NAME, headers: list[tuple[str, str]] | None = None, **body: Any) -> Reply:
        """POST /chambers as the visitor; `body` adds fields, such as `danake`, beside the name."""
        self.server.ensure_started()
        raw_body = ({} if name is None else {"name": name}) | body if body else None
        reply = self.visitor.create_chamber(name, raw_body=raw_body, headers=headers)
        if reply.status == 201:
            created = reply.json
            self.chamber = ChamberAccess(created["id"], created["obol"], created["url"], name)
            self.chambers.append(self.chamber)
        return reply

    def ensure_chamber(self) -> ChamberAccess:
        if self.chamber is None:
            reply = self.create_chamber()
            assert reply.status == 201, f"chamber creation failed: {reply.status} {reply.text}"
        return self.current_chamber

    def join(self, who: str, **kwargs: Any) -> Reply:
        chamber = kwargs.pop("chamber", None) or self.ensure_chamber()
        return self.member(who).join(chamber, **kwargs)

    def joined(self, who: str) -> Member:
        reply = self.join(who)
        assert reply.status == 200, f"{who} could not join: {reply.status} {reply.text}"
        return self.member(who)

    def connect(self, who: str, **kwargs: Any) -> StreamConnection:
        """Open a stream. Before the first `When`, also wait until the others have seen a new member arrive."""
        member = self.member(who)
        first_stream = not member.live_connections
        others = [m for m in self.members.values() if m is not member and m.chamber == member.chamber and m.live_connections]

        connection = member.connect(**kwargs)
        if connection.status == 200:
            assert connection.snapshot["client_id"], "snapshot carries no client_id"
            if first_stream and not self._marked:
                for other in others:
                    other.stream.wait_for_event("presence", ECHO_SECONDS, status="join", client_id=member.client_id)
        return connection

    def connected(self, *names: str) -> None:
        for who in names:
            self.joined(who)
            self.connect(who)

    def post_op(self, who: str, op: JSON | str | bytes) -> Reply:
        reply = self.member(who).post_op(op)
        self.op_replies.append(reply)
        if isinstance(op, dict):
            self.posted_ops.append(PostedOp(who, op, reply))
            if reply.status == 200 and reply.seq is not None:
                self.objects.note_op(op)
        return reply

    def applied_ops(self, who: str) -> list[PostedOp]:
        """The ops `who` posted over HTTP that applied, oldest first."""
        return [posted for posted in self.posted_ops if posted.who == who and posted.seq is not None]

    def last_applied_seqs(self, who: str, count: int = 1) -> list[int]:
        """The seqs of the last `count` ops `who` applied over HTTP, newest first."""
        seqs = [posted.seq for posted in self.applied_ops(who) if posted.seq is not None]
        assert len(seqs) >= count, f"{who} has applied {len(seqs)} op(s) over HTTP, expected at least {count}"
        return seqs[::-1][:count]

    def latest_seq(self) -> int:
        """The highest seq any op posted over HTTP applied with, 0 before any."""
        return max((posted.seq for posted in self.posted_ops if posted.seq is not None), default=0)

    def add_object(self, who: str, nick: str, obj: JSON, op_id: str | None = None) -> Reply:
        obj["id"] = self.objects.id_of(nick)
        return self.post_op(who, objs.add_op(obj, op_id))

    def seed(self, nick: str, obj: JSON, by: str | None = None) -> int:
        """Add a nicknamed object over HTTP and wait until every open view has it."""
        obj["id"] = self.objects.id_of(nick)
        author = by or self.helper.name
        reply = self.post_op(author, objs.add_op(obj))
        assert reply.status == 200 and reply.seq is not None, f"seeding {nick!r} failed: {reply.status} {reply.text}"
        self.await_echo(reply.seq)
        return reply.seq

    def await_echo(self, seq: int) -> None:
        """Wait until the op with `seq` reached every open view: the browser model, and HTTP streams."""
        for page in self.chamber_pages.values():
            page.await_seq(seq)
        for member in self.members.values():
            if member.chamber == self.chamber and member.live_connections:
                member.wait_for_seq(seq, ECHO_SECONDS)

    def chamber_page(self, who: str) -> "Chamber":
        assert who in self.chamber_pages, f"{who} has no board open"
        return self.chamber_pages[who]

    def open_chamber_page(self, who: str, *, touch: bool = False) -> "Chamber":
        """Open `who`'s page in the current chamber, creating one if none exists; a page it replaces is closed."""
        from steps.chamber import Chamber

        self.ensure_chamber()
        replaced = self.chamber_pages.get(who)
        self.chamber_pages[who] = Chamber.open_touch(self, who) if touch else Chamber.open(self, who)
        if replaced is not None:
            replaced.close()
        return self.chamber_pages[who]

    def begin_when(self) -> None:
        """Remember how much each stream, the log, the metrics, and the browser have seen, once per scenario."""
        if self._marked:
            return
        self._marked = True
        for member in self.members.values():
            member.mark()
        self._log_mark = self.server.log.mark()
        if self.server.running:
            self._metrics_mark, self._metrics_mark_problem = snapshot(self.server)
        for page in self.chamber_pages.values():
            page.mark()

    @property
    def log_mark(self) -> int:
        return self._log_mark

    @property
    def metrics_mark(self) -> Exposition:
        """The metrics as they read when the first When step began."""
        assert self._metrics_mark is not None, f"no metrics baseline: {self._metrics_mark_problem}"
        return self._metrics_mark

    def observed(self, who: str, nick: str) -> JSON | None:
        """The object as `who`'s streams show it: the latest snapshot, then add/update/effects replayed."""
        object_id = self.objects.id_of(nick)
        state: JSON | None = None

        for connection in self.member(who).connections:
            for event in list(connection.events):
                state = _replay(state, event.name, event.data, object_id)

        return state

    def expect_observed(self, who: str, nick: str, check: Callable[[JSON], bool], timeout: float = ECHO_SECONDS) -> JSON:
        def attempt() -> JSON | None:
            state = self.observed(who, nick)
            return state if state is not None and check(state) else None

        return expect_eventually(attempt, timeout, f"{who} seeing {nick!r} as expected")

    def close(self) -> None:
        """Close everything; the server is closed whatever fails first, and the first failure is re-raised."""
        failures: list[Exception] = []
        closers = [page.close for page in self.chamber_pages.values()] + [member.close for member in self.members.values()]
        closers += [connection.close for connection in self.raw_connections]
        for closer in closers:
            try:
                closer()
            except Exception as error:
                failures.append(error)
        try:
            self.server.close()
        finally:
            if failures:
                raise failures[0]


def _replay(state: JSON | None, name: str, data: JSON, object_id: str) -> JSON | None:
    if name == "snapshot":
        return next((dict(o) for o in data["objects"] if o["id"] == object_id), None)
    if name != "op":
        return state

    op = data["op"]
    if op["type"] == "batch":
        applied = [(inner, inner.get("effects", [])) for inner in op["ops"]]
    elif op["type"] == "revert":
        applied = [(inner, inner.get("effects", [])) for inner in op["ops"]] + [(op, data.get("effects", []))]
    else:
        applied = [(op, data.get("effects", []))]
    for inner, effects in applied:
        state = _replay_op(state, inner, effects, object_id)

    return state


def _replay_op(state: JSON | None, op: JSON, effects: list[JSON], object_id: str) -> JSON | None:
    """`state` after one op and its effects; a revert's own effects follow the ops it holds ([SYNC-3c])."""
    if op["type"] == "add" and op["object"]["id"] == object_id:
        state = dict(op["object"])
    elif op["type"] == "update" and op["id"] == object_id and state is not None:
        state = {**state, **op["patch"]}
    elif op["type"] == "delete" and op["id"] == object_id:
        state = None

    for effect in effects:
        if effect["id"] == object_id and state is not None:
            state = _applied_effect(state, effect)

    return state


def _applied_effect(state: JSON, effect: JSON) -> JSON:
    """`state` after one effect, as clients apply it: a freed line's new `points` keep its other props ([LINE-4b]),
    and a patch, such as a frame's release, replaces the fields it lists ([FRAME-7b])."""
    if "points" in effect:
        return {**state, "props": {**state["props"], "points": effect["points"]}}
    return {**state, **effect["patch"]}
