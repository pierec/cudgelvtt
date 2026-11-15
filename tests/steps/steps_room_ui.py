"""Step definitions: room_ui."""

from pytest_bdd import given, then, when

from steps import objects as objs
from steps.harness import expect_eventually
from steps.rx import POINT, QUOTED, SIZE, WHO, rx
from steps.steps_common import DRAG_INTERMEDIATE, RECEIVE_SECONDS, SHAPE, expect_model_object, object_fields
from steps.vtt import Vtt

NEW_NOTE = "the new note"


def parent_of(vtt: Vtt, who: str, nick: str) -> str | None:
    return expect_model_object(vtt, who, nick).get("parent") or ""


def expect_parent(vtt: Vtt, who: str, nick: str, parent: str | None) -> None:
    page = vtt.chamber_page(who)
    page.barrier()
    expected = vtt.objects.id_of(parent) if parent else ""
    expect_eventually(lambda: parent_of(vtt, who, nick) == expected, RECEIVE_SECONDS, f"{nick!r} with parent {parent!r} in {who}'s model")


def expect_update_sent(vtt: Vtt, who: str, nick: str) -> None:
    page = vtt.chamber_page(who)
    object_id = vtt.objects.id_of(nick)
    expect_eventually(
        lambda: any(op["type"] == "update" and op["id"] == object_id for op in page.sent_object_ops()),
        RECEIVE_SECONDS,
        f"{who}'s drag sending an update of {nick!r}",
    )


@given(
    rx(
        "a board open for {who} containing a {shape} room {nick} at {at} sized {size}",
        who=WHO(),
        shape=SHAPE,
        nick=QUOTED("nick"),
        at=POINT(),
        size=SIZE(),
    )
)
def _(vtt: Vtt, who: str, shape: str, nick: str, x: float, y: float, w: float, h: float):
    vtt.open_chamber_page(who)
    vtt.seed(nick, objs.room(props={**objs.default_props("room"), "shape": shape}, **object_fields(vtt, x, y, w, h)))


@when(rx("{who} drags {nick} so its center lands at {at}", who=WHO(), nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    vtt.chamber_page(who).drag_object(vtt.objects.id_of(nick), center_to=(x, y), intermediate=DRAG_INTERMEDIATE)
    expect_update_sent(vtt, who, nick)


@when(rx("{who} holds {nick} so its center is at {at} without releasing", who=WHO(), nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    vtt.chamber_page(who).drag_object(vtt.objects.id_of(nick), center_to=(x, y), intermediate=DRAG_INTERMEDIATE, hold=True)


@when(rx("{who} drags {nick} across {room} so its center lands at {at}", who=WHO(), nick=QUOTED("nick"), room=QUOTED("room"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, room: str, x: float, y: float):
    page = vtt.chamber_page(who)
    over = page.render_center(vtt.objects.id_of(room))
    page.drag_object(vtt.objects.id_of(nick), center_to=(x, y), via=[over], intermediate=DRAG_INTERMEDIATE)
    expect_update_sent(vtt, who, nick)


@when(rx("{who} places a new note with the note tool at {at}", who=WHO(), at=POINT()))
def _(vtt: Vtt, who: str, x: float, y: float):
    vtt.chamber_page(who).place_note(NEW_NOTE, at=(x, y))


@then(rx("{nick} is not a child of {parent} in {who}'s model", nick=QUOTED("nick"), parent=QUOTED("parent"), who=WHO()))
def _(vtt: Vtt, nick: str, parent: str, who: str):
    vtt.chamber_page(who).barrier()
    actual = parent_of(vtt, who, nick)
    assert actual != vtt.objects.id_of(parent), f"{nick!r} is a child of {parent!r} in {who}'s model"


@then(rx("{nick} has no parent in {who}'s model", nick=QUOTED("nick"), who=WHO()))
def _(vtt: Vtt, nick: str, who: str):
    expect_parent(vtt, who, nick, None)


@then(rx("the new note is a child of {parent} in {who}'s model", parent=QUOTED("parent"), who=WHO()))
def _(vtt: Vtt, parent: str, who: str):
    expect_parent(vtt, who, NEW_NOTE, parent)
