"""Step definitions: api."""

import json
import re
from dataclasses import dataclass, replace
from html.parser import HTMLParser
from http.client import HTTPConnection
from urllib.parse import urlsplit

from pytest_bdd import given, then, when

from steps import images
from steps import objects as objs
from steps.harness import HOST, env_name, expect_eventually
from steps.members import Member, Reply, StreamEvent
from steps.rx import ENUM, INT, QUOTED, WHO, Fragment, rx
from steps.server_log import UPLOAD_SERVED, logged, with_fields
from steps.steps_common import NONEXISTENT_CHAMBER, RECEIVE_SECONDS, expect_forms, upload_recorded
from steps.vtt import Vtt

STATIC_REFERENCE = re.compile(r"""(?:src|href)\s*=\s*["'](/static/[^"']+)["']""")
SVG_DOCUMENT = b'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>'
UPLOADS = {
    "an SVG document": (SVG_DOCUMENT, "image/svg+xml"),
    "a plain text file": (b"just some words, nothing to see\n", "text/plain"),
    "a text file named image.png": (b"just some words, nothing to see\n", "image/png"),
}
GENERATED_REQUEST_ID = re.compile(r"[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{16}")
STRONG_ENTITY_TAG = re.compile(r'"[\x21\x23-\x7e]*"')
REQUEST_ID_SHAPE = re.compile(r"[A-Za-z0-9._:-]{1,64}")
MALFORMED_REQUEST_IDS = {
    "of 65 characters": "a" * 65,
    "holding a space": "proxy 42",
    "holding a slash": "proxy/42",
    "that is empty": "",
}
# What a browser sends when it navigates to a page, so it accepts HTML ([API-12]).
BROWSER_NAVIGATION_ACCEPT = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
CHAMBER_PAGES = {"chamber page": "", "chamber join page": "/join", "obol reveal page": "/reveal"}
CHAMBER_PAGE = ENUM("page", *CHAMBER_PAGES)
UNREADABLE_CHAMBER_ID = "UNREADAB"
JSON_STRING = re.compile(r'"((?:[^"\\]|\\.)*)"', re.S)
JSON_STRING_PIECE = re.compile(r"\\u[0-9A-Fa-f]{4}|\\.|[^\\]", re.S)
STREAM_EVENT = ENUM("event", "op event", "snapshot")


class Headings(HTMLParser):
    """The text of every `h1` in a page, whitespace collapsed."""

    def __init__(self) -> None:
        super().__init__()
        self.texts: list[str] = []
        self._depth = 0
        self._parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "h1":
            self._depth += 1

    def handle_endtag(self, tag: str) -> None:
        if tag == "h1" and self._depth:
            self._depth -= 1
            if not self._depth:
                self.texts.append(" ".join("".join(self._parts).split()))
                self._parts = []

    def handle_data(self, data: str) -> None:
        if self._depth:
            self._parts.append(data)


def get_unnormalized(member: Member, path: str) -> Reply:
    """GET with the path exactly as written, so no client library tidies it before the server sees it."""
    port = urlsplit(member.base()).port
    headers = {"Host": f"{HOST}:{port}"}
    cookie = member.cookies.header(urlsplit(path).path)
    if cookie:
        headers["Cookie"] = cookie

    connection = HTTPConnection(HOST, port, timeout=10)
    try:
        connection.request("GET", path, headers=headers)
        response = connection.getresponse()
        reply = Reply(
            response.status,
            {name.lower(): value for name, value in response.getheaders()},
            response.read(),
            [value for name, value in response.getheaders() if name.lower() == "set-cookie"],
        )
    finally:
        connection.close()

    member.last_reply = reply
    member.on_reply(reply)
    return reply


def as_written(inner: str) -> str:
    """The inside of a JSON string with the hex digits of each `\\u` escape in lowercase, a choice JSON leaves to the writer."""
    return "".join(piece.lower() if piece.startswith("\\u") else piece for piece in JSON_STRING_PIECE.findall(inner))


def expect_written_as(raw: str, text: str, written: str, what: str) -> None:
    """Every JSON string in `raw` that holds `text` writes it exactly as `written` ([API-13], [API-13b])."""
    forms = []
    for token in JSON_STRING.finditer(raw):
        try:
            decoded = json.loads(token.group(0), strict=False)
        except ValueError:
            continue
        if decoded == text:
            forms.append(token.group(1))

    assert forms, f"no JSON string in {what} holds {text!r}: {raw[:300]!r}"
    wrong = [form for form in forms if as_written(form) != as_written(written)]
    assert not wrong, f"{what} writes {text!r} as {wrong[0]!r}, expected {written!r}"


def received_note_text(vtt: Vtt, who: str, event: str, nick: str) -> tuple[StreamEvent, str]:
    """The op event adding `nick`, or the snapshot holding it, that `who` received, and the note's text in it."""
    object_id = vtt.objects.id_of(nick)

    if event == "op event":
        def added() -> StreamEvent | None:
            events = vtt.member(who).stream.events_named("op", since_mark=True)
            return next((e for e in events if e.data["op"]["type"] == "add" and e.data["op"]["object"]["id"] == object_id), None)

        received = expect_eventually(added, RECEIVE_SECONDS, f"{who} receiving the add of {nick!r}")
        return received, received.data["op"]["object"]["props"]["text"]

    received = vtt.member(who).stream.wait_for_event("snapshot")
    held = [obj for obj in received.data["objects"] if obj["id"] == object_id]
    assert held, f"{who}'s snapshot holds no {nick!r}"
    return received, held[0]["props"]["text"]


def board_shell_assets(vtt: Vtt) -> list[str]:
    chamber = vtt.ensure_chamber()
    shell = vtt.joined("Alice").get(chamber.path)
    assert shell.status == 200, f"the board shell answered {shell.status}"
    assets = STATIC_REFERENCE.findall(shell.text)
    assert assets, f"the board shell references no /static/ asset:\n{shell.text[:500]}"
    return assets


@when("a visitor requests the landing page")
def _(vtt: Vtt):
    vtt.server.ensure_started()
    vtt.visitor.get("/")


@when(rx("a visitor requests the path {path} accepting {accept}", path=QUOTED("path"), accept=QUOTED("accept")))
def _(vtt: Vtt, path: str, accept: str):
    vtt.server.ensure_started()
    vtt.visitor.get(path, headers={"Accept": accept})


@when(rx("a visitor's browser requests the path {path}", path=QUOTED("path")))
def _(vtt: Vtt, path: str):
    vtt.server.ensure_started()
    vtt.visitor.get(path, headers={"Accept": BROWSER_NAVIGATION_ACCEPT})


@when(rx("a visitor's browser requests the path {path} on the metrics listener", path=QUOTED("path")))
def _(vtt: Vtt, path: str):
    vtt.server.ensure_started()
    port = vtt.server.metrics_port
    assert port is not None, "the server was given no metrics port"

    connection = HTTPConnection(HOST, port, timeout=10)
    try:
        connection.request("GET", path, headers={"Accept": BROWSER_NAVIGATION_ACCEPT})
        response = connection.getresponse()
        reply = Reply(response.status, {name.lower(): value for name, value in response.getheaders()}, response.read())
    finally:
        connection.close()

    vtt.note_reply(reply)


@when(rx("a visitor's browser requests the {page} of a nonexistent chamber", page=CHAMBER_PAGE))
def _(vtt: Vtt, page: str):
    vtt.server.ensure_started()
    vtt.visitor.get(NONEXISTENT_CHAMBER.path + CHAMBER_PAGES[page], headers={"Accept": BROWSER_NAVIGATION_ACCEPT})


@given("a chamber whose storage cannot be read")
def _(vtt: Vtt):
    vtt.server.ensure_started()
    directory = vtt.server.data_dir / "chambers" / UNREADABLE_CHAMBER_ID
    assert not directory.exists(), f"{directory} already exists"
    directory.mkdir(parents=True)
    (directory / "chamber.db").write_bytes(b"This chamber's database is not a database at all.\n" * 8)


@when("a visitor's browser requests that chamber's page")
def _(vtt: Vtt):
    vtt.visitor.get(f"/c/{UNREADABLE_CHAMBER_ID}", headers={"Accept": BROWSER_NAVIGATION_ACCEPT})


@when("a visitor requests a static asset referenced by the board shell")
def _(vtt: Vtt):
    for asset in board_shell_assets(vtt):
        if vtt.visitor.get(asset).status != 200:
            break


@when(rx("a visitor requests the static asset {path}", path=QUOTED("path")))
def _(vtt: Vtt, path: str):
    vtt.server.ensure_started()
    reply = vtt.visitor.get(path)
    assert reply.status == 200, f"{path} answered {reply.status}"


def hold_asset(vtt: Vtt, path: str) -> Reply:
    reply = vtt.visitor.get(path)
    assert reply.status == 200, f"{path} answered {reply.status}"
    vtt.held_assets[path] = reply
    return reply


def held_asset(vtt: Vtt) -> tuple[str, Reply]:
    assert len(vtt.held_assets) == 1, f"expected one held asset, holding {list(vtt.held_assets)}"
    return next(iter(vtt.held_assets.items()))


def held_tag(vtt: Vtt) -> tuple[str, str]:
    path, reply = held_asset(vtt)
    tag = reply.headers.get("etag")
    assert tag, f"{path} carries no ETag: {reply.headers}"
    return path, tag


@given("a visitor holds a static asset referenced by the board shell")
def _(vtt: Vtt):
    hold_asset(vtt, board_shell_assets(vtt)[0])


@given("a visitor holds the entity tag of a static asset referenced by the board shell")
def _(vtt: Vtt):
    path = board_shell_assets(vtt)[0]
    reply = hold_asset(vtt, path)
    assert reply.headers.get("etag"), f"{path} carries no ETag to hold: {reply.headers}"


@when("the visitor requests that asset with its entity tag")
def _(vtt: Vtt):
    path, tag = held_tag(vtt)
    vtt.visitor.get(path, headers={"If-None-Match": tag})


@when(rx("the visitor requests that asset with the entity tag {tag}", tag=QUOTED("tag")))
def _(vtt: Vtt, tag: str):
    path, reply = held_asset(vtt)
    stale = f'"{tag}"'
    assert reply.headers.get("etag") != stale, f"{path} currently carries the tag {stale}, so it is not stale"
    vtt.visitor.get(path, headers={"If-None-Match": stale})


@when("the visitor requests that asset again")
def _(vtt: Vtt):
    path, _ = held_asset(vtt)
    vtt.visitor.get(path)


@when("a visitor requests every static asset referenced by the board shell")
def _(vtt: Vtt):
    for path in dict.fromkeys(board_shell_assets(vtt)):
        hold_asset(vtt, path)


@given(rx("{who} holds the entity tag of that upload", who=WHO()))
def _(vtt: Vtt, who: str):
    assert vtt.last_upload is not None, "no upload has been made"
    file = vtt.last_upload["reply"].json["file"]
    path = f"{vtt.current_chamber.path}/img/{file}"
    reply = vtt.member(who).get(path)
    assert reply.status == 200, f"{path} answered {reply.status}"
    tag = reply.headers.get("etag")
    assert tag, f"{path} carries no ETag: {reply.headers}"
    vtt.held_assets[path] = reply


@when(rx("{who} requests that upload with its entity tag", who=WHO()))
def _(vtt: Vtt, who: str):
    path, tag = held_tag(vtt)
    vtt.member(who).get(path, headers={"If-None-Match": tag})


@when(rx("{who} requests that upload with a stale entity tag", who=WHO()))
def _(vtt: Vtt, who: str):
    assert vtt.last_upload is not None, "no upload has been made"
    file = vtt.last_upload["reply"].json["file"]
    stem = file.rsplit(".", 1)[0]
    assert stem != "0" * 64, f"the upload's tag is already the stale tag: {file}"
    tag = '"' + "0" * 64 + '"'
    vtt.member(who).get(f"{vtt.current_chamber.path}/img/{file}", headers={"If-None-Match": tag})


@when(rx("{who} uploads a PNG declared as {declared}", who=WHO(), declared=QUOTED("declared")))
def _(vtt: Vtt, who: str, declared: str):
    upload_recorded(vtt, who, images.png(40, 30), declared)


@when(rx("{who} uploads {content}", who=WHO(), content=ENUM("content", *UPLOADS)))
def _(vtt: Vtt, who: str, content: str):
    body, declared = UPLOADS[content]
    upload_recorded(vtt, who, body, declared)


@when(rx("{who} requests the image path {path}", who=WHO(), path=QUOTED("path")))
def _(vtt: Vtt, who: str, path: str):
    get_unnormalized(vtt.member(who), f"{vtt.current_chamber.path}/img/{path}")


@given(rx("another chamber joined by {who}", who=WHO()))
def _(vtt: Vtt, who: str):
    reply = vtt.create_chamber("Other")
    assert reply.status == 201, f"chamber creation failed: {reply.status} {reply.text}"
    vtt.joined(who)


@when(rx("{who} requests {owner}'s upload through the other chamber", who=WHO(), owner=WHO("owner")))
def _(vtt: Vtt, who: str, owner: str):
    assert vtt.last_upload is not None, "no upload has been made"
    file = vtt.last_upload["reply"].json["file"]
    vtt.member(who).fetch_image(file)


@then("the page shows the create-chamber form")
def _(vtt: Vtt):
    expect_forms(vtt.reply.text, with_obol_input=False, what="create-chamber form")


@then(rx("the response content type is {content_type}", content_type=QUOTED("content_type")))
def _(vtt: Vtt, content_type: str):
    assert vtt.reply.content_type == content_type, f"content type is {vtt.reply.content_type!r} (status {vtt.reply.status})"


@then(rx("the page's heading reads {text}", text=QUOTED("text")))
def _(vtt: Vtt, text: str):
    headings = Headings()
    headings.feed(vtt.reply.text)
    assert headings.texts == [text], f"the page (status {vtt.reply.status}) has main headings {headings.texts}, expected only {text!r}:\n{vtt.reply.text[:500]}"


@then(rx("the response has header {name} of {value}", name=QUOTED("name"), value=QUOTED("value")))
def _(vtt: Vtt, name: str, value: str):
    actual = vtt.reply.headers.get(name.lower())
    assert actual == value, f"header {name} is {actual!r}, expected {value!r} (status {vtt.reply.status})"


@then("the response carries a strong entity tag")
def _(vtt: Vtt):
    tag = vtt.reply.headers.get("etag")
    assert tag is not None, f"the response carries no ETag: {vtt.reply.status} {vtt.reply.headers}"
    assert STRONG_ENTITY_TAG.fullmatch(tag), f"the ETag {tag!r} is not a strong entity tag"


@then("the response has no body")
def _(vtt: Vtt):
    assert vtt.reply.body == b"", f"the response (status {vtt.reply.status}) has a {len(vtt.reply.body)}-byte body"


@then("the response body is the whole asset")
def _(vtt: Vtt):
    path, held = held_asset(vtt)
    assert held.body, f"{path} was held with an empty body"
    assert vtt.reply.body == held.body, f"{path} answered {len(vtt.reply.body)} bytes, the whole asset is {len(held.body)}"


@then("the response carries the same entity tag")
def _(vtt: Vtt):
    path, tag = held_tag(vtt)
    assert vtt.reply.status == 200, f"{path} answered {vtt.reply.status}"
    assert vtt.reply.headers.get("etag") == tag, f"{path} now carries the ETag {vtt.reply.headers.get('etag')!r}, before {tag!r}"


@then("each asset carries a different entity tag")
def _(vtt: Vtt):
    assert len(vtt.held_assets) >= 2, f"need two assets to compare, holding {list(vtt.held_assets)}"
    bodies = {path: reply.body for path, reply in vtt.held_assets.items()}
    assert len(set(bodies.values())) == len(bodies), f"some referenced assets have identical bytes: {list(bodies)}"
    tags = {path: reply.headers.get("etag") for path, reply in vtt.held_assets.items()}
    untagged = [path for path, tag in tags.items() if not tag]
    assert not untagged, f"these assets carry no ETag: {untagged}"
    assert len(set(tags.values())) == len(tags), f"assets with different bytes share a tag: {tags}"


@then("the entity tag names the uploaded image")
def _(vtt: Vtt):
    assert vtt.last_upload is not None, "no upload has been made"
    tag = vtt.reply.headers.get("etag")
    assert tag, f"the upload response carries no ETag: {vtt.reply.status} {vtt.reply.headers}"
    file = vtt.last_upload["reply"].json["file"]
    expected = f'"{file.rsplit(".", 1)[0]}"'
    assert tag == expected, f"the upload's ETag is {tag!r}, expected its hash name {expected}"


@then("the response body is the uploaded image")
def _(vtt: Vtt):
    assert vtt.last_upload is not None, "no upload has been made"
    assert vtt.reply.body == vtt.last_upload["bytes"], (
        f"the upload response carries {len(vtt.reply.body)} bytes, the image has {len(vtt.last_upload['bytes'])}"
    )


@then("the server saw one upload request in total")
def _(vtt: Vtt):
    assert vtt.last_upload is not None, "no upload has been made"
    file = vtt.last_upload["reply"].json["file"]

    for page in vtt.chamber_pages.values():
        page.barrier()
    found = logged(vtt.server.log, UPLOAD_SERVED, with_fields({"file": file}))
    assert len(found) == 1, f"the server saw {len(found)} requests for {file}, expected one: {found}"


@then(rx("the upload reports natural size {w} by {h}", w=INT("w"), h=INT("h")))
def _(vtt: Vtt, w: int, h: int):
    assert vtt.last_upload is not None, "no upload has been made"
    reply = vtt.last_upload["reply"]
    assert reply.status == 201, f"upload answered {reply.status}: {reply.text}"
    reported = (reply.json["natural_w"], reply.json["natural_h"])
    assert reported == (w, h), f"upload reports natural size {reported}, expected {(w, h)}"


@then(rx("the file name has extension {extension}", extension=QUOTED("extension")))
def _(vtt: Vtt, extension: str):
    assert vtt.last_upload is not None, "no upload has been made"
    reply = vtt.last_upload["reply"]
    assert reply.status == 201, f"upload answered {reply.status}: {reply.text}"
    assert reply.json["file"].rsplit(".", 1)[-1] == extension, f"stored file is named {reply.json['file']!r}"


def expect_generated_request_id(reply: Reply) -> str:
    request_id = reply.request_id
    assert request_id is not None, f"the response carries no X-Request-Id: {reply.status} {reply.headers}"
    assert GENERATED_REQUEST_ID.fullmatch(request_id), f"the X-Request-Id {request_id!r} is not 16 characters of the chamber alphabet"
    return request_id


@when(rx("a visitor creates a chamber named {name} with a request id {malformed}", name=QUOTED("name"), malformed=ENUM("malformed", *MALFORMED_REQUEST_IDS)))
def _(vtt: Vtt, name: str, malformed: str):
    vtt.create_chamber(name, headers=[("X-Request-Id", MALFORMED_REQUEST_IDS[malformed])])


@when(rx("a visitor creates a chamber named {name} with the request ids {first} and {second}", name=QUOTED("name"), first=QUOTED("first"), second=QUOTED("second")))
def _(vtt: Vtt, name: str, first: str, second: str):
    vtt.create_chamber(name, headers=[("X-Request-Id", first), ("X-Request-Id", second)])


@then("the response names a request id")
def _(vtt: Vtt):
    request_id = vtt.reply.request_id
    assert request_id is not None, f"the response carries no X-Request-Id: {vtt.reply.status} {vtt.reply.headers}"
    assert REQUEST_ID_SHAPE.fullmatch(request_id), f"the X-Request-Id {request_id!r} is not 1 to 64 request id characters"


@then(rx("the response names the request id {request_id}", request_id=QUOTED("request_id")))
def _(vtt: Vtt, request_id: str):
    assert vtt.reply.request_id == request_id, f"the response names the request id {vtt.reply.request_id!r}, expected {request_id!r}"


@then("the response names a generated request id")
def _(vtt: Vtt):
    expect_generated_request_id(vtt.reply)


@then("the last two responses name different generated request ids")
def _(vtt: Vtt):
    assert len(vtt.replies) >= 2, f"only {len(vtt.replies)} responses were received"
    first, second = (expect_generated_request_id(reply) for reply in vtt.replies[-2:])
    assert first != second, f"both responses name the request id {first!r}"


@then(rx("{who}'s {event} writes the text of {nick} as {written}", who=WHO(), event=STREAM_EVENT, nick=QUOTED("nick"), written=QUOTED("written")))
def _(vtt: Vtt, who: str, event: str, nick: str, written: str):
    received, text = received_note_text(vtt, who, event, nick)
    expect_written_as(received.raw, text, written, f"{who}'s {event}")


@then(rx("the response writes the name as {written}", written=QUOTED("written")))
def _(vtt: Vtt, written: str):
    reply = vtt.reply
    assert reply.status == 200, f"the response is {reply.status} {reply.text}"
    expect_written_as(reply.text, reply.json["name"], written, "the response")


JSON_TYPE = "application/json"
# An `Origin` header: a quoted value, or the server's own origin, which names the Host the test client sends.
ORIGIN = Fragment(r'(?:"(?P<origin>[^"]*)"|(?P<own_origin>the server\'s own origin))')
JSON_ROUTES = ("chambers", "join", "chamber join", "name", "ops", "signals")
WRITE_ROUTE = ENUM("route", *JSON_ROUTES, "img")
JSON_ROUTE = ENUM("route", *JSON_ROUTES)
OP_FAULT = ENUM("fault", "without her session cookie", "to a chamber that does not exist", "to a path that does not exist", "declared as plain text", "that is not JSON")
OP_BODY = ENUM("body", "that is not JSON", "larger than the op body limit")
READ = ENUM("read", "chamber page", "event stream")
NOT_JSON = b"not json at all"
NOWHERE = "/nowhere"
DEFAULT_OP_PAYLOAD_BYTES = 262144


@dataclass(frozen=True)
class Write:
    """One write request as the test client sends it; `declared` is its Content-Type, None for none."""

    path: str
    body: bytes
    declared: str | None = JSON_TYPE


def origin_header(vtt: Vtt, origin: str | None, own_origin: str | None) -> tuple[str, str]:
    return ("Origin", vtt.server.base if own_origin else origin or "")


def joined_member(vtt: Vtt, who: str) -> Member:
    member = vtt.member(who)
    assert member.chamber is not None, f"{who} has not joined a chamber"
    return member


def note_op_body(vtt: Vtt, nick: str | None = None, text: str | None = None) -> bytes:
    note = objs.note() if text is None else objs.note(text=text)
    if nick is not None:
        note["id"] = vtt.objects.id_of(nick)
    return json.dumps(objs.add_op(note)).encode()


def json_body(fields: dict) -> bytes:
    return json.dumps(fields).encode()


def note_write(vtt: Vtt, member: Member, nick: str | None = None) -> Write:
    assert member.chamber is not None, f"{member.name} has not joined a chamber"
    return Write(f"{member.chamber.path}/ops", note_op_body(vtt, nick))


def route_write(vtt: Vtt, member: Member, route: str) -> Write:
    """The request `route` takes from `member` when nothing is wrong with it."""
    chamber = member.chamber
    assert chamber is not None, f"{member.name} has not joined a chamber"
    if route == "chambers":
        return Write("/chambers", json_body({"name": "Keep"}))
    if route == "join":
        return Write("/join", json_body({"obol": chamber.obol}))
    if route == "chamber join":
        return Write(f"{chamber.path}/join", json_body({"obol": chamber.obol}))
    if route == "name":
        return Write(f"{chamber.path}/name", json_body({"name": member.name}))
    if route == "ops":
        return note_write(vtt, member)
    if route == "signals":
        return Write(f"{chamber.path}/signals", json_body({"type": "beckon", "target": {"x": 0, "y": 0, "w": 0, "h": 0}}))
    return Write(f"{chamber.path}/img", images.png(8, 8), "image/png")


def send_write(member: Member, write: Write, *headers: tuple[str, str]) -> Reply:
    declared = [] if write.declared is None else [("Content-Type", write.declared)]
    return member.post(write.path, content=write.body, headers=declared + list(headers))


def op_body_limit(vtt: Vtt) -> int:
    return int(vtt.server.env.get(env_name("quotas.op_payload_bytes"), DEFAULT_OP_PAYLOAD_BYTES))


@when(rx("{who} adds a note {nick} with Sec-Fetch-Site {site} from {origin}", who=WHO(), nick=QUOTED("nick"), site=QUOTED("site"), origin=ORIGIN))
def _(vtt: Vtt, who: str, nick: str, site: str, origin: str | None, own_origin: str | None):
    member = joined_member(vtt, who)
    send_write(member, note_write(vtt, member, nick), ("Sec-Fetch-Site", site), origin_header(vtt, origin, own_origin))


@when(rx("{who} adds a note {nick} from {origin}", who=WHO(), nick=QUOTED("nick"), origin=ORIGIN))
def _(vtt: Vtt, who: str, nick: str, origin: str | None, own_origin: str | None):
    member = joined_member(vtt, who)
    send_write(member, note_write(vtt, member, nick), origin_header(vtt, origin, own_origin))


@when(rx("{who} adds a note {nick} from {origin} addressed to the host {host}", who=WHO(), nick=QUOTED("nick"), origin=ORIGIN, host=QUOTED("host")))
def _(vtt: Vtt, who: str, nick: str, origin: str | None, own_origin: str | None, host: str):
    """The request names `host` as its Host, as a reverse proxy that forwards it does."""
    member = joined_member(vtt, who)
    send_write(member, note_write(vtt, member, nick), origin_header(vtt, origin, own_origin), ("Host", host))


@when(rx("{who} requests the {route} route from {origin}", who=WHO(), route=WRITE_ROUTE, origin=ORIGIN))
def _(vtt: Vtt, who: str, route: str, origin: str | None, own_origin: str | None):
    member = joined_member(vtt, who)
    send_write(member, route_write(vtt, member, route), origin_header(vtt, origin, own_origin))


@when(rx("a visitor creates a chamber named {name} from {origin}", name=QUOTED("name"), origin=ORIGIN))
def _(vtt: Vtt, name: str, origin: str | None, own_origin: str | None):
    vtt.server.ensure_started()
    send_write(vtt.visitor, Write("/chambers", json_body({"name": name})), origin_header(vtt, origin, own_origin))


@when(rx("{who} requests the {read} with Sec-Fetch-Site {site}", who=WHO(), read=READ, site=QUOTED("site")))
def _(vtt: Vtt, who: str, read: str, site: str):
    member = joined_member(vtt, who)
    chamber = member.chamber
    assert chamber is not None, f"{who} has not joined a chamber"
    if read == "event stream":
        member.connect(headers={"Sec-Fetch-Site": site})
    else:
        member.get(chamber.path, headers={"Sec-Fetch-Site": site})


@then("the server holds no chamber")
def _(vtt: Vtt):
    directory = vtt.server.data_dir / "chambers"
    held = sorted(entry.name for entry in directory.iterdir()) if directory.exists() else []
    assert not held, f"the server holds chambers {held}"


@when(rx("{who} sends an op {fault} from {origin}", who=WHO(), fault=OP_FAULT, origin=ORIGIN))
def _(vtt: Vtt, who: str, fault: str, origin: str | None, own_origin: str | None):
    member = joined_member(vtt, who)
    write = note_write(vtt, member)
    if fault == "without her session cookie":
        assert member.cookies.cookies, f"{who} holds no session cookie to leave out"
        member.cookies.forget()
    elif fault == "to a chamber that does not exist":
        write = replace(write, path=f"{NONEXISTENT_CHAMBER.path}/ops")
    elif fault == "to a path that does not exist":
        write = replace(write, path=NOWHERE)
    elif fault == "declared as plain text":
        write = replace(write, declared="text/plain")
    else:
        write = replace(write, body=NOT_JSON)
    send_write(member, write, origin_header(vtt, origin, own_origin))


@when(rx("{who} requests the {route} route declared as {declared}", who=WHO(), route=JSON_ROUTE, declared=QUOTED("declared")))
def _(vtt: Vtt, who: str, route: str, declared: str):
    member = joined_member(vtt, who)
    send_write(member, replace(route_write(vtt, member, route), declared=declared))


@when(rx("{who} requests the {route} route with no declared type", who=WHO(), route=JSON_ROUTE))
def _(vtt: Vtt, who: str, route: str):
    member = joined_member(vtt, who)
    send_write(member, replace(route_write(vtt, member, route), declared=None))


@when(rx("{who} sends an op {body} declared as {declared}", who=WHO(), body=OP_BODY, declared=QUOTED("declared")))
def _(vtt: Vtt, who: str, body: str, declared: str):
    member = joined_member(vtt, who)
    if body == "that is not JSON":
        content = NOT_JSON
    else:
        limit = op_body_limit(vtt)
        content = note_op_body(vtt, text="x" * (limit + 1))
        assert len(content) > limit, f"the op body is {len(content)} bytes, not over the {limit}-byte limit"
    send_write(member, replace(note_write(vtt, member), body=content, declared=declared))
