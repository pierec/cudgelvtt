"""Step definitions: api."""

import re
from http.client import HTTPConnection
from urllib.parse import urlsplit

from pytest_bdd import given, then, when

from steps import images
from steps.harness import HOST
from steps.members import Member, Reply
from steps.rx import ENUM, INT, QUOTED, WHO, rx
from steps.steps_common import expect_forms, upload_recorded
from steps.vtt import Vtt

STATIC_REFERENCE = re.compile(r"""(?:src|href)\s*=\s*["'](/static/[^"']+)["']""")
SVG_DOCUMENT = b'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>'
UPLOADS = {
    "an SVG document": (SVG_DOCUMENT, "image/svg+xml"),
    "a plain text file": (b"just some words, nothing to see\n", "text/plain"),
    "a text file named image.png": (b"just some words, nothing to see\n", "image/png"),
}
IMAGE_FORMAT = ENUM("format", "PNG", "JPEG", "WebP", "GIF")
GENERATED_REQUEST_ID = re.compile(r"[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{16}")
REQUEST_ID_SHAPE = re.compile(r"[A-Za-z0-9._:-]{1,64}")
MALFORMED_REQUEST_IDS = {
    "of 65 characters": "a" * 65,
    "holding a space": "proxy 42",
    "holding a slash": "proxy/42",
    "that is empty": "",
}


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


@when("a visitor requests a static asset referenced by the board shell")
def _(vtt: Vtt):
    for asset in board_shell_assets(vtt):
        if vtt.visitor.get(asset).status != 200:
            break


@when(rx("{who} uploads a {w} by {h} {format} image", who=WHO(), w=INT("w"), h=INT("h"), format=IMAGE_FORMAT))
def _(vtt: Vtt, who: str, w: int, h: int, format: str):
    upload_recorded(vtt, who, images.image_of(format, w, h), images.CONTENT_TYPES[format.upper()])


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


@then(rx("the response has header {name} of {value}", name=QUOTED("name"), value=QUOTED("value")))
def _(vtt: Vtt, name: str, value: str):
    actual = vtt.reply.headers.get(name.lower())
    assert actual == value, f"header {name} is {actual!r}, expected {value!r} (status {vtt.reply.status})"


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
