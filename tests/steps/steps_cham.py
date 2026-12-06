"""Step definitions: cham."""

import json
import time
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

import pytest
from pytest_bdd import given, then, when

from steps import images
from steps import objects as objs
from steps.cookies import StoredCookie, parse_set_cookie
from steps.harness import expect_eventually
from steps.members import ChamberAccess, Member, Reply
from steps.rx import CHARACTERS, ENUM, INT, QUOTED, WHO, Fragment, rx
from steps.server_log import ABSENCE_SECONDS, server_lines
from steps.chamber import Chamber
from steps.steps_common import LOST_SOUL, NONEXISTENT_CHAMBER, RECEIVE_SECONDS, STATIC_SCRIPT, canonical_danake, expect_presence, forms_of, has_obol_input, sole_page
from steps.vtt import VISITOR, Vtt

STATIC_ASSET = "/static/look.css"
OTHER_BROWSER = "Alice's other browser"
NEWCOMER = "Newcomer"
OBOL_GROUP = 3

NAME_SPEC = Fragment(r"(?P<spec>an empty name|a whitespace name|a (?P<length>\d+)-character name)", {"length": int})
ROUTE = ENUM("route", "events", "ops", "signals", "img", "name")
GUARDED_ROUTE = ENUM("route", "page", "name", "events", "ops", "img", "reveal")
OBOL_WRITING = ENUM("written", "in lowercase", "without its hyphen", "in groups split by spaces")


@dataclass
class SessionTarget:
    """The chamber a session-only route is requested from, when it is not the member's own."""

    chamber: ChamberAccess | None = None


@pytest.fixture
def session_target() -> SessionTarget:
    return SessionTarget()


def name_from(spec: str, length: int | None) -> str:
    if spec == "an empty name":
        return ""
    if spec == "a whitespace name":
        return "   "
    assert length is not None, f"unrecognised name {spec!r}"
    return "x" * length


def session_cookie(reply: Reply) -> StoredCookie:
    assert reply.set_cookies, f"the response sets no cookie (status {reply.status})"
    return parse_set_cookie(reply.set_cookies[0], "/")


def named_chamber(vtt: Vtt, name: str) -> ChamberAccess:
    matches = [chamber for chamber in vtt.chambers if chamber.name == name]
    assert len(matches) == 1, f"{len(matches)} chambers are named {name!r}, expected one"
    return matches[0]


def has_attribute(cookie: StoredCookie, attribute: str) -> bool:
    key, _, value = attribute.partition("=")
    present = key.lower() in cookie.attributes
    return present and (not value or cookie.attributes[key.lower()].lower() == value.lower())


def expect_characters_from(value: str, length: int, alphabet: str, what: str) -> None:
    assert len(value) == length, f"{what} {value!r} has {len(value)} characters, expected {length}"
    stray = sorted(set(value) - set(alphabet))
    assert not stray, f"{what} {value!r} has characters outside the alphabet: {stray}"


def created_chamber(reply: Reply) -> ChamberAccess:
    assert reply.status == 201, f"chamber creation failed: {reply.status} {reply.text}"
    created = reply.json
    return ChamberAccess(created["id"], created["obol"], created["url"])


def written_obol(obol: str, written: str) -> str:
    if written == "in lowercase":
        return obol.lower()
    compact = obol.replace("-", "")
    if written == "without its hyphen":
        return compact
    return " ".join(compact[start : start + OBOL_GROUP] for start in range(0, len(compact), OBOL_GROUP))


def request_route(member: Member, route: str, chamber: ChamberAccess) -> Reply:
    if route == "page":
        return member.get(chamber.path)
    if route == "reveal":
        return member.get(chamber.path + "/reveal")
    if route == "name":
        return member.post(f"{chamber.path}/name", json={"name": member.name})
    if route == "events":
        member.connect(chamber=chamber)
        assert member.last_reply is not None
        return member.last_reply
    if route == "ops":
        return member.post_op(objs.add_op(objs.note(x=0, y=0)), chamber)
    if route == "signals":
        return member.beckon({"x": 0, "y": 0, "w": 0, "h": 0}, chamber)
    return member.post(f"{chamber.path}/img", content=images.png(8, 8), headers={"Content-Type": "image/png"})


def own_peer_name(member: Member, snapshot: dict) -> str:
    own = [peer for peer in snapshot["peers"] if peer.get("client_id") == member.client_id]
    assert len(own) == 1, f"the snapshot lists {len(own)} peers with {member.name}'s client id {member.client_id!r}: {snapshot['peers']}"
    return own[0]["name"]


def data_files(vtt: Vtt) -> list[Path]:
    return [path for path in vtt.server.data_dir.rglob("*") if path.is_file()]


@given("a visitor created a chamber without a name")
def _(vtt: Vtt):
    reply = vtt.create_chamber(None)
    assert reply.status == 201, f"chamber creation failed: {reply.status} {reply.text}"


@when(rx("a visitor creates a chamber with {spec}", spec=NAME_SPEC))
def _(vtt: Vtt, spec: str, length: int | None):
    vtt.create_chamber(name_from(spec, length))


@when(rx("a visitor creates a chamber named the characters {characters}", characters=CHARACTERS))
def _(vtt: Vtt, characters: str):
    vtt.create_chamber(characters)


@when(rx("a visitor creates {n} chambers", n=INT("n")))
def _(vtt: Vtt, n: int):
    for index in range(n):
        reply = vtt.create_chamber(f"Chamber {index}")
        assert reply.status == 201, f"chamber {index} creation failed: {reply.status} {reply.text}"


@when(rx("{who} joins that chamber", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.join(who)


@when(rx("{who} joins that chamber again from another browser", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.join(OTHER_BROWSER, name=who)


@when(rx("{who} joins with the obol {written}", who=WHO(), written=OBOL_WRITING))
def _(vtt: Vtt, who: str, written: str):
    vtt.join(who, obol=written_obol(vtt.current_chamber.obol, written), take_name=False)


@when(rx("{who} joins with that chamber's id and the secret {secret}", who=WHO(), secret=QUOTED("secret")))
def _(vtt: Vtt, who: str, secret: str):
    assert secret != vtt.current_chamber.secret, "the wrong secret is the chamber's own"
    vtt.join(who, obol=f"{vtt.current_chamber.id}-{secret}", take_name=False)


@when(rx("{who} joins that chamber through its path", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.join(who, via_path=True)


@when(rx("{who} joins {chamber} through its path with the obol of {obol_of}", who=WHO(), chamber=QUOTED("chamber"), obol_of=QUOTED("obol_of")))
def _(vtt: Vtt, who: str, chamber: str, obol_of: str):
    vtt.join(who, chamber=named_chamber(vtt, chamber), obol=named_chamber(vtt, obol_of).obol, via_path=True, take_name=False)


@when(rx("{who} joins through the path of a chamber that does not exist with the obol of {obol_of}", who=WHO(), obol_of=QUOTED("obol_of")))
def _(vtt: Vtt, who: str, obol_of: str):
    vtt.join(who, chamber=NONEXISTENT_CHAMBER, obol=named_chamber(vtt, obol_of).obol, via_path=True, take_name=False)


@when("a newcomer joins the chamber")
def _(vtt: Vtt):
    vtt.join(NEWCOMER, take_name=False)


@when(rx("{who} changes the display name to {spec}", who=WHO(), spec=NAME_SPEC))
def _(vtt: Vtt, who: str, spec: str, length: int | None):
    vtt.member(who).rename(name_from(spec, length))


@when(rx("{who} changes the display name to the characters {characters}", who=WHO(), characters=CHARACTERS))
def _(vtt: Vtt, who: str, characters: str):
    vtt.member(who).rename(characters)


@given("a chamber with Bob connected and Alice away")
def _(vtt: Vtt):
    vtt.joined("Alice")
    vtt.connected("Bob")


@given(rx("{who} took the name {name}", who=WHO(), name=QUOTED("name")))
def _(vtt: Vtt, who: str, name: str):
    reply = vtt.member(who).rename(name)
    assert reply.status == 200, f"{who} could not take the name {name!r}: {reply.status} {reply.text}"


UNSESSIONED_STATUS = {
    "the landing page": 200,
    "a static asset": 200,
    "the chamber page": 303,
    "the chamber's join page": 200,
    "the chamber's image": 401,
    "the chamber's event stream": 401,
}
UNSESSIONED_REQUEST = ENUM("what", *UNSESSIONED_STATUS)


@when(rx("a visitor without a session requests {what}", what=UNSESSIONED_REQUEST))
def _(vtt: Vtt, what: str):
    visitor = vtt.visitor
    assert not visitor.cookies.cookies, f"the visitor holds cookies: {visitor.cookies.cookies}"
    chamber = vtt.current_chamber

    if what == "the landing page":
        visitor.get("/")
    elif what == "a static asset":
        visitor.get(STATIC_ASSET)
    elif what == "the chamber page":
        visitor.get(chamber.path)
    elif what == "the chamber's join page":
        visitor.get(chamber.path + "/join")
    elif what == "the chamber's image":
        assert vtt.last_upload is not None, "no image has been uploaded"
        visitor.fetch_image(vtt.last_upload["reply"].json["file"], chamber)
    else:
        visitor.connect(chamber=chamber)

    answered = vtt.reply.status
    assert answered == UNSESSIONED_STATUS[what], f"{what} answered {answered}, not {UNSESSIONED_STATUS[what]}"


@when("a visitor requests the chamber page using the lowercase id")
def _(vtt: Vtt):
    vtt.visitor.get(f"/c/{vtt.current_chamber.id.lower()}")


@when("a visitor requests the chamber join page")
def _(vtt: Vtt):
    vtt.visitor.get(vtt.current_chamber.path + "/join")


@when("a visitor requests the chamber join page using the lowercase id")
def _(vtt: Vtt):
    vtt.visitor.get(f"/c/{vtt.current_chamber.id.lower()}/join")


@when(rx("{who} requests the chamber join page", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.member(who).get(vtt.current_chamber.path + "/join")


@when("a visitor requests the obol reveal page")
def _(vtt: Vtt):
    vtt.visitor.get(vtt.current_chamber.path + "/reveal")


@when("a visitor requests the obol reveal page using the lowercase id")
def _(vtt: Vtt):
    vtt.visitor.get(f"/c/{vtt.current_chamber.id.lower()}/reveal")


@when(rx("{who} requests the obol reveal page", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.member(who).get(vtt.current_chamber.path + "/reveal")


@when(rx("a visitor requests the {route} route of a nonexistent chamber", route=GUARDED_ROUTE))
def _(vtt: Vtt, route: str):
    vtt.server.ensure_started()
    request_route(vtt.visitor, route, NONEXISTENT_CHAMBER)


@given(rx("{who}'s session cookie is missing", who=WHO()))
def _(vtt: Vtt, who: str):
    member = vtt.member(who)
    assert member.cookies.cookies, f"{who} holds no session cookie to lose"
    member.cookies.forget()


@given(rx("{who}'s session cookie is tampered", who=WHO()))
def _(vtt: Vtt, who: str):
    member = vtt.member(who)
    assert member.cookies.cookies, f"{who} holds no session cookie to tamper with"
    member.cookies.tamper()


@given(rx("{who}'s session cookie is issued for another chamber", who=WHO()))
def _(vtt: Vtt, who: str, session_target: SessionTarget):
    member = vtt.member(who)
    assert member.cookies.cookies, f"{who} holds no session cookie to reuse"
    other = created_chamber(vtt.visitor.create_chamber("Other"))
    member.cookies.rebind(vtt.current_chamber.id, other.id)
    session_target.chamber = other


@when(rx("{who} requests the {route} route", who=WHO(), route=ROUTE))
def _(vtt: Vtt, who: str, route: str, session_target: SessionTarget):
    member = vtt.member(who)
    chamber = session_target.chamber or member.chamber
    assert chamber is not None, f"{who} has not joined a chamber"
    request_route(member, route, chamber)


@then(rx("the chamber id has {n} characters from {alphabet}", n=INT("n"), alphabet=QUOTED("alphabet")))
def _(vtt: Vtt, n: int, alphabet: str):
    expect_characters_from(vtt.reply.json["id"], n, alphabet, "chamber id")


@then("the obol is the chamber id, a hyphen, and a secret")
def _(vtt: Vtt):
    created = vtt.reply.json
    chamber_id, hyphen, secret = created["obol"].partition("-")
    assert hyphen and chamber_id == created["id"], f"obol {created['obol']!r} does not begin with chamber id {created['id']!r} and a hyphen"
    assert secret and "-" not in secret, f"obol {created['obol']!r} has no single secret after the hyphen"


@then(rx("the obol secret has {n} characters from {alphabet}", n=INT("n"), alphabet=QUOTED("alphabet")))
def _(vtt: Vtt, n: int, alphabet: str):
    created = vtt.reply.json
    expect_characters_from(created["obol"].removeprefix(f"{created['id']}-"), n, alphabet, "obol secret")


@then(rx("the newcomer is named {prefix} and {n} characters from {alphabet}", prefix=QUOTED("prefix"), n=INT("n"), alphabet=QUOTED("alphabet")))
def _(vtt: Vtt, prefix: str, n: int, alphabet: str):
    newcomer = vtt.member(NEWCOMER)
    assert newcomer.client_id and newcomer.joined_as, f"the newcomer could not join: {vtt.reply.status} {vtt.reply.text}"
    assert newcomer.joined_as.startswith(prefix), f"the newcomer is named {newcomer.joined_as!r}, which does not begin with {prefix!r}"
    expect_characters_from(newcomer.joined_as.removeprefix(prefix), n, alphabet, "lost-soul suffix")


@then(rx("the response names {name}", name=QUOTED("name")))
def _(vtt: Vtt, name: str):
    assert vtt.reply.json.get("name") == name, f"the response names {vtt.reply.json.get('name')!r}, expected {name!r}"


@then(rx("the response carries {who}'s client id", who=WHO()))
def _(vtt: Vtt, who: str):
    client_id = vtt.member(who).client_id
    assert client_id, f"{who} has no client id"
    assert vtt.reply.json.get("client_id") == client_id, f"the response carries client id {vtt.reply.json.get('client_id')!r}, expected {client_id!r}"


@then(rx("the response url ends with {prefix} followed by the chamber id", prefix=QUOTED("prefix")))
def _(vtt: Vtt, prefix: str):
    created = vtt.reply.json
    assert created["url"].endswith(prefix + created["id"]), f"url {created['url']!r} does not end with {prefix}{created['id']}"


@then("the response redirects to the canonical chamber page")
def _(vtt: Vtt):
    location = vtt.reply.headers.get("location")
    assert location, f"no Location header (status {vtt.reply.status})"
    assert urlsplit(location).path == vtt.current_chamber.path, f"redirects to {location!r}, expected {vtt.current_chamber.path}"


@then("the response redirects to the chamber join page")
def _(vtt: Vtt):
    location = vtt.reply.headers.get("location")
    assert location, f"no Location header (status {vtt.reply.status})"
    expected = vtt.current_chamber.path + "/join"
    assert urlsplit(location).path == expected, f"redirects to {location!r}, expected {expected}"


@then("the response redirects to the canonical chamber join page")
def _(vtt: Vtt):
    location = vtt.reply.headers.get("location")
    assert location, f"no Location header (status {vtt.reply.status})"
    expected = vtt.current_chamber.path + "/join"
    assert urlsplit(location).path == expected, f"redirects to {location!r}, expected {expected}"


@then("the response redirects to the canonical obol reveal route")
def _(vtt: Vtt):
    location = vtt.reply.headers.get("location")
    assert location, f"no Location header (status {vtt.reply.status})"
    expected = vtt.current_chamber.path + "/reveal"
    assert urlsplit(location).path == expected, f"redirects to {location!r}, expected {expected}"


@then("the session cookie path is the canonical chamber path")
def _(vtt: Vtt):
    cookie = session_cookie(vtt.reply)
    assert cookie.attributes.get("path") == vtt.current_chamber.path, f"cookie attributes are {cookie.attributes}"


@then(rx("the session cookie has attribute {attribute}", attribute=QUOTED("attribute")))
def _(vtt: Vtt, attribute: str):
    cookie = session_cookie(vtt.reply)
    assert has_attribute(cookie, attribute), f"cookie lacks {attribute!r}: {vtt.reply.set_cookies[0]}"


@then(rx("the session cookie lacks attribute {attribute}", attribute=QUOTED("attribute")))
def _(vtt: Vtt, attribute: str):
    cookie = session_cookie(vtt.reply)
    assert not has_attribute(cookie, attribute), f"cookie has {attribute!r}: {vtt.reply.set_cookies[0]}"


@then(rx("the response issues a session cookie with {attribute}", attribute=QUOTED("attribute")))
def _(vtt: Vtt, attribute: str):
    cookie = session_cookie(vtt.reply)
    assert has_attribute(cookie, attribute), f"cookie lacks {attribute!r}: {vtt.reply.set_cookies[0]}"


@then("the response issues no session cookie")
@then("the response sets no cookie")
def _(vtt: Vtt):
    assert not vtt.reply.set_cookies, f"the response sets cookies: {vtt.reply.set_cookies}"


@then(rx("the response sets only {who}'s session cookie", who=WHO()))
def _(vtt: Vtt, who: str):
    reply = vtt.reply
    assert reply.status == 200, f"the response failed: {reply.status} {reply.text}"
    assert len(reply.set_cookies) == 1, f"the response sets {len(reply.set_cookies)} cookies, not one: {reply.set_cookies}"

    cookie = parse_set_cookie(reply.set_cookies[0], "/")
    chamber = vtt.member(who).chamber
    assert chamber is not None, f"{who} has not joined a chamber"
    assert cookie.path == chamber.path, f"the cookie's path is {cookie.path!r}, not {who}'s chamber {chamber.path!r}"
    assert "httponly" in cookie.attributes, f"the cookie is not HttpOnly: {reply.set_cookies[0]}"

    held = [c.name for c in vtt.member(who).cookies.for_path(chamber.path)]
    assert held == [cookie.name], f"the response's cookie {cookie.name!r} is not the session cookie {who} holds for the chamber, {held}"


@then(rx("all {n} obols are distinct", n=INT("n")))
def _(vtt: Vtt, n: int):
    obols = [chamber.obol for chamber in vtt.chambers]
    assert len(obols) == n, f"{len(obols)} chambers were created, expected {n}"
    assert len(set(obols)) == n, f"obols repeat: {sorted(obols)}"


@then("no file in the data directory contains the obol secret")
def _(vtt: Vtt):
    secret = vtt.current_chamber.secret.encode()
    files = data_files(vtt)
    assert files, f"the data directory {vtt.server.data_dir} holds no files to search"
    leaking = [str(path) for path in files if secret in path.read_bytes().upper()]
    assert not leaking, f"the obol secret appears in {leaking}"


@then("neither the page nor the snapshot contains the obol")
def _(vtt: Vtt):
    secret = vtt.current_chamber.secret.upper()
    page = vtt.last_page
    assert page is not None, "no chamber page was loaded"
    assert page.status == 200 and page.body, f"the chamber page answered {page.status}"
    snapshot = json.dumps(vtt.member("Alice").snapshot)

    assert secret not in page.text.upper(), "the chamber page contains the obol"
    assert secret not in snapshot.upper(), "the snapshot contains the obol"


@then("the two joins have different client ids")
def _(vtt: Vtt):
    first, second = vtt.member("Alice").client_id, vtt.member(OTHER_BROWSER).client_id
    assert first and second, f"both joins must succeed, got {first!r} and {second!r}"
    assert first != second, f"both joins were given client id {first}"


@then(rx("{who} receives a presence {status} naming {name}", who=WHO(), status=QUOTED("status"), name=QUOTED("name")))
def _(vtt: Vtt, who: str, status: str, name: str):
    expect_presence(vtt, who, status, name, RECEIVE_SECONDS)


@then(rx("{who}'s snapshot names {who2} a lost soul", who=WHO(), who2=WHO("who2")))
def _(vtt: Vtt, who: str, who2: str):
    name = own_peer_name(vtt.member(who2), vtt.member(who).snapshot)
    assert LOST_SOUL.fullmatch(name), f"{who}'s snapshot names {who2} {name!r}, not a lost soul"


@then(rx("{who}'s event stream response issues a session cookie with that lost-soul name", who=WHO()))
def _(vtt: Vtt, who: str):
    member = vtt.member(who)
    chamber = vtt.current_chamber
    lost_soul = own_peer_name(member, member.snapshot)
    assert LOST_SOUL.fullmatch(lost_soul), f"{who}'s snapshot names {who} {lost_soul!r}, not a lost soul"

    issued = [parse_set_cookie(header, f"{chamber.path}/events") for header in member.stream.set_cookies]
    assert any(cookie.path == chamber.path for cookie in issued), f"{who}'s event stream response issues no cookie for {chamber.path}: {member.stream.set_cookies}"

    watchers = [other for other in vtt.members.values() if other is not member and other.chamber == chamber and other.live_connections]
    assert watchers, f"no connected member can see {who} leave"
    for connection in member.live_connections:
        connection.close()
    for watcher in watchers:
        watcher.stream.wait_for_event("presence", RECEIVE_SECONDS, status="leave", client_id=member.client_id)

    member.connect()
    renewed = own_peer_name(member, member.snapshot)
    assert renewed == lost_soul, f"{who} reconnected with the issued cookie as {renewed!r}, expected {lost_soul!r}"


@then("the page shows the board shell")
def _(vtt: Vtt):
    html = vtt.reply.text
    assert STATIC_SCRIPT.search(html), f"the page loads no /static/ script:\n{html[:500]}"
    assert not any(has_obol_input(form) for form in forms_of(html)), f"the page is the join page, not the board shell:\n{html[:500]}"


@then(rx("{who} receives a meta op naming the chamber {name}", who=WHO(), name=QUOTED("name")))
def _(vtt: Vtt, who: str, name: str):
    stream = vtt.member(who).stream

    def renamed() -> bool:
        ops = [event.data["op"] for event in stream.events_named("op", since_mark=True)]
        return any(op["type"] == "meta" and op["patch"].get("name") == name for op in ops)

    expect_eventually(renamed, RECEIVE_SECONDS, f"{who} receiving a meta op naming the chamber {name!r}")


@when(rx("{who}'s session expires", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.chamber_page(who).expire_session()


@then("the rejoin overlay is visible")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(page.rejoin_overlay_visible, RECEIVE_SECONDS, "the rejoin overlay appearing")


def expect_log_free_of(vtt: Vtt, secrets: list[str], what: str) -> None:
    """After ABSENCE_SECONDS, no server line contains any of `secrets`, ignoring case."""
    time.sleep(ABSENCE_SECONDS)
    lines = server_lines(vtt.server.log)
    assert lines, "the server logged nothing to search"
    assert secrets and all(secrets), f"no {what} to search for"

    leaking = [line for line in lines if any(secret.upper() in line.upper() for secret in secrets)]
    assert not leaking, f"{what} appears in the server log: {leaking}"


@then("no server log line contains the obol")
def _(vtt: Vtt):
    expect_log_free_of(vtt, [vtt.current_chamber.secret], "the obol's secret")


@then(rx("no server log line contains {text}", text=QUOTED("text")))
def _(vtt: Vtt, text: str):
    expect_log_free_of(vtt, [text], repr(text))


@then(rx("no server log line contains a session cookie issued to {who}", who=WHO()))
def _(vtt: Vtt, who: str):
    issued = vtt.member(who).cookies.issued
    assert issued, f"{who} was issued no session cookie"
    expect_log_free_of(vtt, issued, f"a session cookie issued to {who}")


JSON_VALUE = Fragment(r"(?P<value>\S+)")


def danake_forms(danake: str) -> list[str]:
    """The danake as written and in its canonical form, both uppercased, for case-insensitive searches."""
    return sorted({danake.upper(), canonical_danake(danake)})


@given(rx("a visitor tried to create a chamber named {name} with the danake {danake}", name=QUOTED("name"), danake=QUOTED("danake")))
def _(vtt: Vtt, name: str, danake: str):
    vtt.create_chamber(name, danake=danake)


@when(rx("a visitor creates a chamber named {name} with the JSON danake {value}", name=QUOTED("name"), value=JSON_VALUE))
def _(vtt: Vtt, name: str, value: str):
    vtt.create_chamber(name, danake=json.loads(value))


@when("a visitor requests the join form of that chamber")
def _(vtt: Vtt):
    vtt.visitor.get(vtt.current_chamber.path + "/join")


@then(rx("no server log line contains the danake {danake}", danake=QUOTED("danake")))
def _(vtt: Vtt, danake: str):
    expect_log_free_of(vtt, danake_forms(danake), f"the danake {danake!r}")


@then(rx("no file in the data directory contains the danake {danake}", danake=QUOTED("danake")))
def _(vtt: Vtt, danake: str):
    forms = [form.encode() for form in danake_forms(danake)]
    files = data_files(vtt)
    assert files, f"the data directory {vtt.server.data_dir} holds no files to search"
    leaking = [str(path) for path in files if any(form in path.read_bytes().upper() for form in forms)]
    assert not leaking, f"the danake {danake!r} appears in {leaking}"


@then(rx("no response so far contains the danake {danake}", danake=QUOTED("danake")))
def _(vtt: Vtt, danake: str):
    forms = danake_forms(danake)
    assert len(vtt.replies) >= 4, f"only {len(vtt.replies)} responses were recorded to search"

    def carries(reply: Reply) -> bool:
        text = (reply.text + "\n".join(f"{k}: {v}" for k, v in reply.headers.items()) + "\n".join(reply.set_cookies)).upper()
        return any(form in text for form in forms)

    leaking = [f"{reply.status} {reply.text[:120]!r}" for reply in vtt.replies if carries(reply)]
    assert not leaking, f"the danake {danake!r} appears in responses: {leaking}"


@given("a visitor on the danake step of the landing page")
def _(vtt: Vtt):
    page = Chamber.open_landing(vtt, VISITOR)
    vtt.chamber_pages[VISITOR] = page
    page.create_chamber_from_landing()
    expect_eventually(page.danake_step_shown, RECEIVE_SECONDS, "the danake step appearing")


@when(rx("the visitor pays the danake {danake}", danake=QUOTED("danake")))
def _(vtt: Vtt, danake: str):
    vtt.chamber_page(VISITOR).pay_danake(danake)


@when(rx("the visitor leaves the danake step with {way}", way=ENUM("way", "the Back button", "the Escape key")))
def _(vtt: Vtt, way: str):
    vtt.chamber_page(VISITOR).leave_danake_step(by_escape=way == "the Escape key")


@when("the visitor joins with the obol of that chamber")
def _(vtt: Vtt):
    vtt.chamber_page(VISITOR).submit_landing_join(vtt.current_chamber.obol)


@then("the landing page shows the danake step in place of the join-or-open choice")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(page.danake_step_shown, RECEIVE_SECONDS, "the danake step appearing")
    assert not page.loc("landing.create").is_visible(), "the Open a New Chamber button is still shown beside the danake step"
    assert not page.loc("join.obol").is_visible(), "the join form is still shown beside the danake step"
    assert page.stayed_on_landing(), f"the visitor left the landing page, now at {page.path}"


@then("the danake field has the focus")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(lambda: page.has_focus("landing.danake"), RECEIVE_SECONDS, "the danake field taking the focus")


@then(rx("the landing page alerts {text}", text=QUOTED("text")))
def _(vtt: Vtt, text: str):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(lambda: page.landing_alert_text() == text, RECEIVE_SECONDS, f"the alert {text!r} (now {page.landing_alert_text()!r})")


@then("the landing page still shows the danake step")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    time.sleep(ABSENCE_SECONDS)
    assert page.danake_step_shown(), "the danake step closed"
    assert page.stayed_on_landing(), f"the visitor left the landing page, now at {page.path}"


@then("the landing page shows the join-or-open choice")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(page.landing_choice_shown, RECEIVE_SECONDS, "the join-or-open choice returning")
    assert not page.loc("landing.danake_step").is_visible(), "the danake step is still shown"


@then(rx("the {name} button has the focus", name=QUOTED("name")))
def _(vtt: Vtt, name: str):
    keys = {"Open a New Chamber": "landing.create"}
    assert name in keys, f"no landing button named {name!r} is known to the steps"
    page = vtt.chamber_page(VISITOR)
    expect_eventually(lambda: page.has_focus(keys[name]), RECEIVE_SECONDS, f"the {name!r} button taking the focus")


@then("the visitor is on the board of that chamber")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    path = vtt.current_chamber.path
    expect_eventually(lambda: page.path == path, RECEIVE_SECONDS, f"the visitor reaching {path}")
    expect_eventually(page.board_shown, RECEIVE_SECONDS, "the board shell showing instead of the join form")
