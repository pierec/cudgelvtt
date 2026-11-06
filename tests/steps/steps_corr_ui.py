"""Step definitions: corr_ui."""

from pytest_bdd import given, then, when

from steps import objects as objs
from steps.harness import approx, expect_eventually
from steps.rx import NUM, POINT, QUOTED, SIZE, WHO, rx
from steps.steps_common import DRAG_INTERMEDIATE, RECEIVE_SECONDS, corridor_in_render_list, expect_applied, last_point
from steps.vtt import Vtt

FREE_START = (300.0, 200.0)


@given(rx("a corridor {nick} with a free last point at {at}", nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, nick: str, x: float, y: float):
    points = [objs.free_point(*FREE_START), objs.free_point(x, y)]
    vtt.seed(nick, objs.corridor(x=0, y=0, points=points))


@given(rx("the grid period is {period}", period=NUM("period")))
def _(vtt: Vtt, period: float):
    reply = vtt.post_op(vtt.helper.name, objs.meta_op(grid_period=period))
    expect_applied(reply)
    vtt.await_echo(reply.seq)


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
