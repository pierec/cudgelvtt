"""Step definitions: corr_ui."""

from pytest_bdd import given, then, when

from steps import objects as objs
from steps.harness import approx, expect_eventually
from steps.rx import INT, NUM, POINT, QUOTED, SIZE, WHO, rx
from steps.steps_common import DRAG_INTERMEDIATE, RECEIVE_SECONDS, corridor_in_render_list, doors_from, expect_applied, last_point, post_by_another_member
from steps.steps_corr import without_door
from steps.vtt import Vtt

FREE_START = (300.0, 200.0)


@given(rx("a corridor {nick} with a free last point at {at}", nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, nick: str, x: float, y: float):
    points = [objs.free_point(*FREE_START), objs.free_point(x, y)]
    vtt.seed(nick, objs.corridor(x=0, y=0, points=points))


@when(rx("another member resizes {nick} to {size}", nick=QUOTED("nick"), size=SIZE()))
def _(vtt: Vtt, nick: str, w: float, h: float):
    reply = vtt.post_op(vtt.helper.name, objs.update_op(vtt.objects.id_of(nick), {"w": w, "h": h}))
    expect_applied(reply)
    vtt.await_echo(reply.seq)


@when(rx("{who} drags that endpoint to {at}", who=WHO(), at=POINT()))
def _(vtt: Vtt, who: str, x: float, y: float):
    page = vtt.chamber_page(who)
    corridor = corridor_in_render_list(page)
    page.select([corridor])
    page.drag(page.render_endpoint(corridor), (x, y), intermediate=DRAG_INTERMEDIATE)


@then(rx("the last point of {nick} has t {t} in {who}'s model", nick=QUOTED("nick"), t=NUM("t"), who=WHO()))
def _(vtt: Vtt, nick: str, t: float, who: str):
    expect_eventually(
        lambda: approx(last_point(vtt, who, nick).get("t", float("nan")), t),
        RECEIVE_SECONDS,
        f"the last point of {nick!r} at t {t} in {who}'s model",
    )


@then(rx("the last point of the new corridor references {room} side {side} in {who}'s model", room=QUOTED("room"), side=QUOTED("side"), who=WHO()))
def _(vtt: Vtt, room: str, side: str, who: str):
    page = vtt.chamber_page(who)
    corridor = page.new_object_id()

    def references() -> bool:
        points = (page.model_object(corridor) or {}).get("props", {}).get("points") or [{}]
        return points[-1].get("room") == vtt.objects.id_of(room) and points[-1].get("side") == side

    expect_eventually(references, RECEIVE_SECONDS, f"the last point of the new corridor referencing {room!r} side {side!r} in {who}'s model")


@when(rx("another member replaces the doors of {nick} with:", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str, datatable: list[list[str]]):
    props = {**vtt.objects.object(nick)["props"], "doors": doors_from(datatable)}
    post_by_another_member(vtt, objs.update_op(vtt.objects.id_of(nick), {"props": props}))


@when(rx("another member removes door {n} of {room}", n=INT("n"), room=QUOTED("room")))
def _(vtt: Vtt, n: int, room: str):
    post_by_another_member(vtt, without_door(vtt, room, n))


@then(rx("the last point of {nick} references door {n} of {room} in {who}'s model", nick=QUOTED("nick"), n=INT("n"), room=QUOTED("room"), who=WHO()))
def _(vtt: Vtt, nick: str, n: int, room: str, who: str):
    expected = objs.door_attachment(vtt.objects.id_of(room), n)
    expect_eventually(lambda: last_point(vtt, who, nick) == expected, RECEIVE_SECONDS, f"the last point of {nick!r} referencing door {n} of {room!r} in {who}'s model")
