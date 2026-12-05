"""Step definitions: sync_ui."""

import time

from pytest_bdd import given, then, when

from steps import objects as objs
from steps.chamber import Chamber
from steps.harness import approx, expect_eventually
from steps.rx import ENUM, INT, NUM, OPT, POINT, QUOTED, S, WHO, Fragment, rx
from steps.steps_common import RECEIVE_SECONDS, expect_applied, sole_page
from steps.vtt import Vtt


def FIELD(group: str) -> Fragment:
    return Fragment(rf"(?P<{group}>[a-z_]+)")


SECOND_TAB = "Alice's rejoined tab"
NOTE_ROW = (20, 20)
NOTE_SPACING = 50
SELECTED_NOTES = 3
RENDER_TOLERANCE = 0.01
KEEP_SECONDS = 1.5
RESYNC_QUIET_SECONDS = 0.5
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


def first_op_resends(page: Chamber) -> list[dict]:
    """The op requests carrying the op id of the first op request since the mark, once it was sent at least twice."""
    requests = page.op_requests()
    if not requests:
        return []
    op_id = requests[0]["body"]["op_id"]
    same = [r for r in requests if isinstance(r["body"], dict) and r["body"].get("op_id") == op_id]
    return same if len(same) >= 2 else []


def lost_op_requests(page: Chamber) -> list[dict]:
    return [r for r in page.op_requests() if r["status"] == 0 and r["end"] is not None]


@given(rx("{who}'s next op will be lost before it reaches the server", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.chamber_page(who).lose_next_ops(1)


@given(rx("{who}'s next {n} ops will be lost before they reach the server", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    vtt.chamber_page(who).lose_next_ops(n)


@given(rx("the reply to {who}'s next op will be lost", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.chamber_page(who).lose_next_reply()


@given(rx("{who}'s op requests fail", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.chamber_page(who).fail_ops()


@given(rx("{who} placed a note {nick} that was never answered", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = vtt.chamber_page(who)
    page.place_note(nick)
    object_id = vtt.objects.id_of(nick)
    answered = [r for r in page.sent_requests(since_mark=False) if r["kind"] == "op" and r["seq"] is not None and r["body"].get("object", {}).get("id") == object_id]
    assert not answered, f"the server answered the op placing {nick!r}: {answered}"


@given(rx("{who}'s next op will be answered with status {status} and no error code", who=WHO(), status=INT("status")))
def _(vtt: Vtt, who: str, status: int):
    vtt.chamber_page(who).answer_next_op(status, None)


@given(rx("{who}'s next op will be answered with status {status} and the code {code}", who=WHO(), status=INT("status"), code=QUOTED("code")))
def _(vtt: Vtt, who: str, status: int, code: str):
    vtt.chamber_page(who).answer_next_op(status, {"error": code})


@given(rx("{who}'s next upload will be lost", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.chamber_page(who).lose_next_upload()


@given(rx("{who} tried to place a note", who=WHO()))
@when(rx("{who} tries to place a note", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.chamber_page(who).try_place_note()


@when(rx("{who} tries to undo", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    page.settle()
    page.press_key("Control+Z")
    page.settle()


@when(rx("another member deletes {nick} meanwhile", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str):
    expect_applied(vtt.post_op(vtt.helper.name, objs.delete_op(vtt.objects.id_of(nick))))


@when(rx("{who} types the chamber name {name} in the top bar", who=WHO(), name=QUOTED("name")))
def _(vtt: Vtt, who: str, name: str):
    page = vtt.chamber_page(who)
    page.rename_chamber(name)
    page.settle()


@then(rx("{who} sent the op again with the same op id", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    expect_eventually(lambda: first_op_resends(page), RECEIVE_SECONDS, f"{who} sending the first op again with its op id; sent: {[r['body'] for r in page.op_requests()]}")


@then(rx("only {who}'s retry carries an age", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    first, retry, *_ = expect_eventually(lambda: first_op_resends(page), RECEIVE_SECONDS, f"{who} sending the first op again")
    assert "age_ms" not in first["body"], f"{who}'s first send of the op carries an age: {first['body']}"
    age = retry["body"].get("age_ms")
    assert isinstance(age, int) and not isinstance(age, bool) and age >= 0, f"{who}'s retry carries no non-negative integer age_ms: {retry['body']}"


@then(rx("{who}'s render list keeps showing {nick} at {at}", who=WHO(), nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    time.sleep(KEEP_SECONDS)
    object_id = vtt.objects.id_of(nick)
    page = vtt.chamber_page(who)
    assert object_id in page.draw_order(), f"{nick!r} left {who}'s render list"
    left, top = render_anchor(vtt, who, nick)
    assert approx(left, x, RENDER_TOLERANCE) and approx(top, y, RENDER_TOLERANCE), f"{who}'s render list shows {nick!r} at ({left}, {top}), expected ({x}, {y})"


@then(rx("{who}'s board resyncs after the second lost op", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    lost = expect_eventually(lambda: lost_op_requests(page)[1:2], RECEIVE_SECONDS, f"{who} losing a second op request in a row")
    second_end = lost[0]["end"]
    expect_eventually(lambda: any(t > second_end for t in page.snapshot_times()), RECEIVE_SECONDS, f"{who}'s board resyncing after the second lost op request")


@then(rx("{who}'s board did not resync", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    page.barrier()
    time.sleep(RESYNC_QUIET_SECONDS)
    resyncs = page.snapshots_since_mark()
    assert resyncs == 0, f"{who}'s board received {resyncs} snapshot(s) during the scenario"


@then(rx("{who} resends the op within {seconds} second{s} of the connection returning", who=WHO(), seconds=NUM("seconds"), s=S()))
def _(vtt: Vtt, who: str, seconds: float):
    page = vtt.chamber_page(who)
    restored = page.restored_at()
    assert restored is not None, f"{who}'s connection never returned"
    deadline = restored + seconds * 1000

    def resent() -> bool:
        return any(restored <= r["start"] <= deadline for r in page.op_requests())

    expect_eventually(resent, RECEIVE_SECONDS, f"{who} resending the op within {seconds} s of the connection returning; op requests started at {[r['start'] - restored for r in page.op_requests()]} ms from it")


@then(rx("{who} sent no upload", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    page.barrier()
    uploads = page.upload_requests()
    assert uploads == [], f"{who} sent {len(uploads)} upload(s)"


@then(rx("the chamber name field shows {name}", name=QUOTED("name")))
def _(vtt: Vtt, name: str):
    page = sole_page(vtt)
    page.barrier()
    shown = page.chamber_name()
    assert shown == name, f"the chamber name field shows {shown!r}, expected {name!r}"


@then(rx("{who}'s board draws {text} on {nick}", who=WHO(), text=QUOTED("text"), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, text: str, nick: str):
    page = vtt.chamber_page(who)
    object_id = vtt.objects.id_of(nick)

    def drawn() -> str:
        return " ".join(line.get("text", "") for line in page.render_entry(object_id).get("lines", []))

    expect_eventually(lambda: text in drawn(), RECEIVE_SECONDS, f"{who}'s board drawing {text!r} on {nick!r}")


@then(rx("{who}'s single posted update of {nick} carries {a} and {b}", who=WHO(), nick=QUOTED("nick"), a=FIELD("a"), b=FIELD("b")))
def _(vtt: Vtt, who: str, nick: str, a: str, b: str):
    page = vtt.chamber_page(who)
    object_id = vtt.objects.id_of(nick)

    def only_update() -> dict | None:
        updates = [op for op in page.sent_ops() if op.get("type") == "update" and op.get("id") == object_id]
        return updates[0] if len(updates) == 1 else None

    expect_eventually(only_update, RECEIVE_SECONDS, f"{who} posting one update of {nick!r}; posted: {page.sent_ops()}")
    page.barrier()
    op = only_update()
    assert op is not None, f"{who} posted more than one update of {nick!r}: {page.sent_ops()}"
    patch = op.get("patch") or {}
    assert a in patch and b in patch, f"{who}'s posted update of {nick!r} patches {sorted(patch)}, expected both {a!r} and {b!r}: {op}"


BATCH_KINDS = {"adds": "add", "updates": "update", "deletes": "delete"}


@then(rx("{who}'s last {n} ops sent are batches of {m} {kind}", who=WHO(), n=INT("n"), m=INT("m"), kind=ENUM("kind", *BATCH_KINDS)))
def _(vtt: Vtt, who: str, n: int, m: int, kind: str):
    page = vtt.chamber_page(who)
    kind = BATCH_KINDS[kind]

    def tail() -> list[dict] | None:
        ops = page.sent_ops()
        if len(ops) < n:
            return None
        last = ops[-n:]
        return last if all(op.get("type") == "batch" for op in last) else None

    expect_eventually(tail, RECEIVE_SECONDS, f"{who} posting {n} batches; posted: {page.sent_ops()}")
    page.barrier()
    last = page.sent_ops()[-n:]
    assert len(page.sent_ops()) >= n, f"{who} posted {len(page.sent_ops())} op(s), expected at least {n}"
    for batch in last:
        assert batch.get("type") == "batch", f"{who}'s last {n} ops are not all batches: {last}"
        types = [op.get("type") for op in batch.get("ops", [])]
        assert types == [kind] * m, f"{who}'s batch holds {types}, expected {m} {kind} ops"
