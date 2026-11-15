"""Step definitions: sync_ui."""

from pytest_bdd import given, then, when

from steps import objects as objs
from steps.chamber import Chamber
from steps.harness import approx, expect_eventually
from steps.rx import INT, OPT, POINT, QUOTED, WHO, Fragment, rx
from steps.steps_common import RECEIVE_SECONDS
from steps.vtt import Vtt

SECOND_TAB = "Alice's rejoined tab"
NOTE_ROW = (100, 100)
NOTE_SPACING = 200
SELECTED_NOTES = 3
RENDER_TOLERANCE = 0.01
THROUGH = OPT(" through ", Fragment(INT("steps").regex + " intermediate positions", INT("steps").casts))


def expect_rejection_consumed(page: Chamber, object_id: str, before: dict | None) -> None:
    expect_eventually(lambda: any(r["synthetic"] for r in page.sent_requests() if r["kind"] == "op"), RECEIVE_SECONDS, f"{page.name}'s drag sending the op that was rejected")
    page.barrier()
    after = page.model_object(object_id)
    assert before is not None and after is not None, f"{object_id} left {page.name}'s model during the rejected drag"
    assert (after["x"], after["y"]) == (before["x"], before["y"]), f"the rejected drag moved {object_id} in {page.name}'s model from {(before['x'], before['y'])} to {(after['x'], after['y'])}"


def render_anchor(vtt: Vtt, who: str, nick: str) -> tuple[float, float]:
    return vtt.chamber_page(who).render_corners(vtt.objects.id_of(nick))[0]


@given(rx("a board open for {who} with the event stream paused", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.open_chamber_page(who).pause_events()


def row_note(index: int) -> str:
    return f"Row note {index + 1}"


@given(rx("a board open for {who} containing {n} notes", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    vtt.open_chamber_page(who)
    left, top = NOTE_ROW
    for index in range(n):
        vtt.seed(row_note(index), objs.note(x=left + index * NOTE_SPACING, y=top))


@when(rx("{who} deletes the {n} notes one by one", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    page = vtt.chamber_page(who)
    for index in range(n):
        object_id = vtt.objects.id_of(row_note(index))
        page.click_object(object_id)
        expect_eventually(lambda: page.selection() == [object_id], RECEIVE_SECONDS, f"{who} selecting {row_note(index)!r}")
        page.delete_selection()


@given(rx("a board open for {who} containing {n} selected notes", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    page = vtt.open_chamber_page(who)
    left, top = NOTE_ROW
    ids = []
    for index in range(n):
        nick = f"Selected {index + 1}"
        vtt.seed(nick, objs.note(x=left + index * NOTE_SPACING, y=top))
        ids.append(vtt.objects.id_of(nick))
    page.select(ids)


@given(rx("the server delays op responses by {ms} milliseconds", ms=INT("ms")))
def _(vtt: Vtt, ms: int):
    for page in vtt.chamber_pages.values():
        page.delay_op_responses(ms)


@when("the event stream resumes")
def _(vtt: Vtt):
    for page in vtt.chamber_pages.values():
        page.resume_events()


@when(rx("{who} holds {nick} at {to} without releasing", who=WHO(), nick=QUOTED("nick"), to=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    vtt.chamber_page(who).drag_object(vtt.objects.id_of(nick), anchor_to=(x, y), hold=True)


@when(rx("{who} drags {nick} to {to}{through}", who=WHO(), nick=QUOTED("nick"), to=POINT(), through=THROUGH ))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, steps: int | None):
    page = vtt.chamber_page(who)
    object_id = vtt.objects.id_of(nick)
    rejection_armed = page.rejection_armed()
    before = page.model_object(object_id)
    page.drag_object(object_id, anchor_to=(x, y), intermediate=steps or 0)
    if rejection_armed:
        expect_rejection_consumed(page, object_id, before)


@when(rx("{who} presses {nick} and releases it without moving", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = vtt.chamber_page(who)
    page.use_tool("select")
    grab = page.pick_point(vtt.objects.id_of(nick))
    page.drag(grab, grab)
    object_id = vtt.objects.id_of(nick)
    expect_eventually(lambda: page.selection() == [object_id], RECEIVE_SECONDS, f"{who}'s press and release selecting {nick!r}")


@then(rx("{who}'s model contains {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = vtt.chamber_page(who)
    expect_eventually(lambda: page.model_object(vtt.objects.id_of(nick)) is not None, RECEIVE_SECONDS, f"{nick!r} in {who}'s model")


@then(rx("{who}'s model does not contain {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = vtt.chamber_page(who)
    page.barrier()
    assert page.model_object(vtt.objects.id_of(nick)) is None, f"{nick!r} is in {who}'s model before its echo"


@then(rx("{who}'s render list shows {nick} at {at}", who=WHO(), nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    def shown() -> bool:
        left, top = render_anchor(vtt, who, nick)
        return approx(left, x, RENDER_TOLERANCE) and approx(top, y, RENDER_TOLERANCE)

    expect_eventually(shown, RECEIVE_SECONDS, f"{nick!r} at ({x}, {y}) in {who}'s render list")


@then(rx("{who} never has more than {n} op request in flight", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    page = vtt.chamber_page(who)
    expect_eventually(lambda: len(page.sent_ops()) >= SELECTED_NOTES, RECEIVE_SECONDS, f"{who} sending the deletes")
    page.barrier()
    in_flight = page.max_ops_in_flight()
    assert in_flight <= n, f"{who} had {in_flight} op requests in flight at once, expected at most {n}"


@given(rx("{who} joins the chamber again in a second tab of the same browser", who=WHO()))
def _(vtt: Vtt, who: str):
    first = vtt.chamber_page(who)
    path = vtt.current_chamber.path

    def session() -> list[str]:
        return [cookie["value"] for cookie in first.context.cookies() if cookie["path"] == path]

    before = session()
    joined = first.context.request.post(f"{vtt.server.base}/join", data={"obol": vtt.current_chamber.obol})
    assert joined.status == 200, f"{who} could not join again: {joined.status} {joined.text()}"
    after = session()
    assert len(before) == 1 and len(after) == 1 and before != after, f"joining again did not replace {who}'s session cookie: {before} -> {after}"
    vtt.chamber_pages[SECOND_TAB] = first.new_tab()


@then(rx("{who}'s board no longer shows {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = vtt.chamber_page(who)
    object_id = vtt.objects.id_of(nick)
    expect_eventually(lambda: object_id not in page.draw_order(), RECEIVE_SECONDS, f"{nick!r} leaving {who}'s render list")
