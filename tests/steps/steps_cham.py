"""Step definitions: cham."""

import json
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
from steps.rx import ENUM, INT, QUOTED, WHO, Fragment, rx
from steps.steps_common import RECEIVE_SECONDS, STATIC_SCRIPT, expect_presence, forms_of, has_obol_input, sole_page
from steps.vtt import Vtt

NONEXISTENT_CHAMBER = ChamberAccess("23456789", "23456789-23456789A", "/c/23456789")
OTHER_BROWSER = "Alice's other browser"
SECOND_MEMBER = "Second member"
NEWCOMER = "Newcomer"
OBOL_GROUP = 3

NAME_SPEC = Fragment(r"(?P<spec>an empty name|a whitespace name|a (?P<length>\d+)-character name)", {"length": int})
ROUTE = ENUM("route", "events", "ops", "img", "name")
GUARDED_ROUTE = ENUM("route", "page", "name", "events", "ops", "img")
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
    if route == "name":
        return member.post(f"{chamber.path}/name", json={"name": member.name})
    if route == "events":
        member.connect(chamber=chamber)
        assert member.last_reply is not None
        return member.last_reply
    if route == "ops":
        return member.post_op(objs.add_op(objs.note(x=0, y=0)), chamber)
    return member.post(f"{chamber.path}/img", content=images.png(8, 8), headers={"Content-Type": "image/png"})


def data_files(vtt: Vtt) -> list[Path]:
    return [path for path in vtt.server.data_dir.rglob("*") if path.is_file()]


def peers_named(vtt: Vtt, member: str, name: str) -> list[dict]:
    return [peer for peer in vtt.member(member).snapshot["peers"] if peer["name"] == name]


@given("a visitor created a chamber without a name")
def _(vtt: Vtt):
    reply = vtt.create_chamber(None)
    assert reply.status == 201, f"chamber creation failed: {reply.status} {reply.text}"


@when(rx("a visitor creates a chamber with {spec}", spec=NAME_SPEC))
def _(vtt: Vtt, spec: str, length: int | None):
    vtt.create_chamber(name_from(spec, length))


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


@when("a newcomer joins the chamber")
def _(vtt: Vtt):
    vtt.join(NEWCOMER, take_name=False)


@given(rx("a chamber with connected members named {first} and {second}", first=QUOTED("first"), second=QUOTED("second")))
def _(vtt: Vtt, first: str, second: str):
    vtt.connected(first, second)


@when(rx("{who} changes the display name to {spec}", who=WHO(), spec=NAME_SPEC))
def _(vtt: Vtt, who: str, spec: str, length: int | None):
    vtt.member(who).rename(name_from(spec, length))


@when(rx("a second member joins as {name}", name=QUOTED("name")))
def _(vtt: Vtt, name: str):
    vtt.join(SECOND_MEMBER, name=name)


@when("that member connects")
def _(vtt: Vtt):
    assert vtt.member(SECOND_MEMBER).client_id, "the second member has not joined"
    vtt.connect(SECOND_MEMBER)


@when("a visitor requests the chamber page using the lowercase id")
def _(vtt: Vtt):
    vtt.visitor.get(f"/c/{vtt.current_chamber.id.lower()}")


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


@then(rx("the newcomer is named {name}", name=QUOTED("name")))
def _(vtt: Vtt, name: str):
    newcomer = vtt.member(NEWCOMER)
    assert newcomer.client_id, f"the newcomer could not join: {vtt.reply.status} {vtt.reply.text}"
    assert newcomer.joined_as == name, f"the newcomer is named {newcomer.joined_as!r}, expected {name!r}"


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


@then(rx("the second snapshot lists {n} peers named {name}", n=INT("n"), name=QUOTED("name")))
def _(vtt: Vtt, n: int, name: str):
    peers = peers_named(vtt, SECOND_MEMBER, name)
    assert len(peers) == n, f"the second snapshot lists {len(peers)} peers named {name!r}, expected {n}: {peers}"


@then("those peers have different client ids")
def _(vtt: Vtt):
    peers = peers_named(vtt, SECOND_MEMBER, "Alice")
    ids = {peer["client_id"] for peer in peers}
    expected = {vtt.member("Alice").client_id, vtt.member(SECOND_MEMBER).client_id}
    assert len(peers) == 2 and ids == expected, f"peers {peers} do not carry the two members' client ids {expected}"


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
