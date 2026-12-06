"""Step definitions: the @ui rules of api."""

from dataclasses import dataclass

import pytest
from pytest_bdd import then, when

from steps import objects as objs
from steps.rx import INT, QUOTED, WHO, rx
from steps.vtt import Vtt


@dataclass
class SiblingPost:
    """The status the server answered a sibling site's page with, which the page itself cannot read."""

    status: int | None = None


@pytest.fixture
def sibling_post() -> SiblingPost:
    return SiblingPost()


@when(rx("a page from a sibling site in {who}'s browser sends her chamber a note {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str, sibling_post: SiblingPost):
    note = objs.note(text=nick)
    note["id"] = vtt.objects.id_of(nick)
    sibling_post.status = vtt.chamber_page(who).post_from_sibling_site(objs.add_op(note))


@then(rx("the server refuses that page's request with status {status}", status=INT("status")))
def _(sibling_post: SiblingPost, status: int):
    assert sibling_post.status is not None, "no sibling site's page sent a request"
    assert sibling_post.status == status, f"the server answered the sibling site's page with {sibling_post.status}, not {status}"


@then(rx("the chamber holds no {nick}", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str):
    """Read after the request was answered, so an applied op is already in the snapshot."""
    object_id = vtt.objects.id_of(nick)
    stream = vtt.helper.connect()
    try:
        held = [o for o in stream.snapshot["objects"] if o["id"] == object_id]
    finally:
        stream.close()
    assert not held, f"the chamber holds {nick!r}: {held}"
