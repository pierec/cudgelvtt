"""Step definitions: undo."""

from collections.abc import Callable

from pytest_bdd import given, then, when

from steps import images
from steps import objects as objs
from steps.chamber import Chamber
from steps.harness import approx, expect_eventually
from steps.rx import ENUM, INT, POINT, QUOTED, WHO, rx
from steps.steps_common import RECEIVE_SECONDS, SeededNotes, expect_model_object, expect_still_shown, post_by_another_member, sole_page, upload_recorded
from steps.vtt import Vtt

SECOND_TAB = "Alice's second tab"
IMAGE_FILE_SIZE = (240, 160)
IMAGE_SIZE = (60, 40)
IMAGE_ANCHOR = (140, 60)
OUTSIDE_THE_HALL = (220, 150)
EDIT_STRIDE = 60
HISTORY = ENUM("history", "undo", "redo")


def await_sent_ops_echoed(vtt: Vtt, page: Chamber) -> None:
    """Wait until every open view has the ops `page` sent, so a later gesture by another member starts from them.

    While the probe holds `page`'s event stream, no echo can arrive, so there is nothing to wait for.
    """
    seqs = [r["seq"] for r in page.sent_requests(since_mark=False) if r["kind"] == "op" and r["seq"] is not None]
    if seqs and not page.stream_held():
        vtt.await_echo(max(seqs))


def drag_to_anchor(vtt: Vtt, who: str, nick: str, x: float, y: float) -> None:
    page = vtt.chamber_page(who)
    page.drag_object(vtt.objects.id_of(nick), anchor_to=(x, y))
    await_sent_ops_echoed(vtt, page)


def drag_selection_out(vtt: Vtt, who: str) -> None:
    page = vtt.chamber_page(who)
    selected = page.selection()
    assert selected, f"{who} has nothing selected to drag"
    page.drag_object(selected[0], center_to=OUTSIDE_THE_HALL)
    await_sent_ops_echoed(vtt, page)


def press_history_shortcut(page: Chamber, history: str) -> None:
    if history == "undo":
        page.undo()
    else:
        page.redo()


def history_depth(page: Chamber, history: str) -> int:
    return page.undo_depth() if history == "undo" else page.redo_depth()


def other_history(history: str) -> str:
    return "redo" if history == "undo" else "undo"


def expect_depth_at_least(page: Chamber, history: str, minimum: int) -> None:
    expect_eventually(lambda: history_depth(page, history) >= minimum, RECEIVE_SECONDS, f"{page.name}'s {history} depth reaching {minimum}")


def consume_history_step(vtt: Vtt, page: Chamber, history: str, press: Callable[[], None]) -> None:
    """Every outcome consumes the step: applied, target vanished, or rejected and discarded."""
    page.settle()
    expect_depth_at_least(page, history, 1)
    before = history_depth(page, history)
    press()
    page.settle()
    expect_eventually(lambda: history_depth(page, history) == before - 1, RECEIVE_SECONDS, f"{page.name}'s {history} depth dropping from {before} to {before - 1}")
    await_sent_ops_echoed(vtt, page)


def answered_ops(page: Chamber) -> list[dict]:
    """Every op request this tab sent that the server applied, oldest first, each with the seq it answered."""
    return [r for r in page.sent_requests(since_mark=False) if r["kind"] == "op" and r["seq"] is not None]


def expect_last_sent_revert(page: Chamber, target_seq: Callable[[], int | None], what: str) -> None:
    def reverts_target() -> bool:
        ops = page.sent_ops()
        seq = target_seq()
        return bool(ops) and seq is not None and ops[-1].get("type") == "revert" and ops[-1].get("seq") == seq

    expect_eventually(reverts_target, RECEIVE_SECONDS, f"{page.name}'s last op sent being a revert of {what}; sent: {page.sent_ops()}")


def free_last_end_patch(vtt: Vtt, nick: str, who: str, x: float, y: float) -> dict:
    line = expect_model_object(vtt, who, nick)
    points = [dict(point) for point in line["props"]["points"]]
    points[-1] = objs.free_end(x - line["x"], y - line["y"])
    return {"props": {**line["props"], "points": points}}


@given(rx("{who} placed a note {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = vtt.chamber_page(who)
    page.place_note(nick)
    await_sent_ops_echoed(vtt, page)
    expect_depth_at_least(page, "undo", 1)


@given(rx("a second tab open for {who} in the same session", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.chamber_pages[SECOND_TAB] = vtt.chamber_page(who).new_tab()


@given(rx("{who} dragged {nick} to {to}", who=WHO(), nick=QUOTED("nick"), to=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    drag_to_anchor(vtt, who, nick, x, y)


@given(rx("{who} dragged {nick} out of {room}", who=WHO(), nick=QUOTED("nick"), room=QUOTED("room")))
def _(vtt: Vtt, who: str, nick: str, room: str):
    page = vtt.chamber_page(who)
    page.drag_object(vtt.objects.id_of(nick), center_to=OUTSIDE_THE_HALL)
    await_sent_ops_echoed(vtt, page)


@given(rx("{who} dragged the selection out of {room}", who=WHO(), room=QUOTED("room")))
def _(vtt: Vtt, who: str, room: str):
    drag_selection_out(vtt, who)


@given(rx("{who} dragged the selection by {delta}", who=WHO(), delta=POINT("dx", "dy")))
def _(vtt: Vtt, who: str, dx: float, dy: float):
    page = vtt.chamber_page(who)
    selected = page.selection()
    assert selected, f"{who} has nothing selected to drag"
    before = {object_id: page.model_object(object_id) for object_id in selected}
    grabbed = before[selected[0]]
    assert grabbed is not None, f"{selected[0]} is not in {who}'s model"
    page.drag_object(selected[0], anchor_to=(grabbed["x"] + dx, grabbed["y"] + dy))
    await_sent_ops_echoed(vtt, page)
    for object_id, was in before.items():
        now = page.model_object(object_id)
        moved = was is not None and now is not None and approx(now["x"], was["x"] + dx) and approx(now["y"], was["y"] + dy)
        assert moved, f"dragging the selection did not move {object_id} by ({dx}, {dy}) in {who}'s model: {was} -> {now}"


@given(rx("a note {nick} at {at} with z {z} and text {text}", nick=QUOTED("nick"), at=POINT(), z=INT("z"), text=QUOTED("text")))
def _(vtt: Vtt, nick: str, x: float, y: float, z: int, text: str):
    vtt.seed(nick, objs.note(x=x, y=y, z=z, text=text))


@given(rx("an image {nick} on the board", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str):
    reply = upload_recorded(vtt, vtt.helper.name, images.png(*IMAGE_FILE_SIZE))
    assert reply.status == 201, f"upload failed: {reply.status} {reply.text}"
    uploaded = reply.json
    w, h = IMAGE_SIZE
    x, y = IMAGE_ANCHOR
    vtt.seed(nick, objs.image(file=uploaded["file"], natural_w=uploaded["natural_w"], natural_h=uploaded["natural_h"], x=x, y=y, w=w, h=h))


@given(rx("another member deleted {nick}", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str):
    post_by_another_member(vtt, objs.delete_op(vtt.objects.id_of(nick)))


@given(rx("another member moved {nick} into {room}", nick=QUOTED("nick"), room=QUOTED("room")))
def _(vtt: Vtt, nick: str, room: str):
    patch = {"parent": vtt.objects.id_of(room), "x": 5, "y": 6}
    post_by_another_member(vtt, vtt.objects.update_of(nick, patch))


@given(rx("another member re-added {nick} at {at}", nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, nick: str, x: float, y: float):
    note = objs.note(x=x, y=y)
    note["id"] = vtt.objects.id_of(nick)
    post_by_another_member(vtt, objs.add_op(note))


@given(rx("another member moved the last end of {nick} to {to}", nick=QUOTED("nick"), to=POINT()))
def _(vtt: Vtt, nick: str, x: float, y: float):
    patch = free_last_end_patch(vtt, nick, "Alice", x, y)
    post_by_another_member(vtt, vtt.objects.update_of(nick, patch))


@given(rx("{who} pressed {history}", who=WHO(), history=HISTORY))
def _(vtt: Vtt, who: str, history: str):
    page = vtt.chamber_page(who)
    consume_history_step(vtt, page, history, lambda: press_history_shortcut(page, history))
    expect_depth_at_least(page, other_history(history), 1)


@when(rx("{who} presses {history}", who=WHO(), history=HISTORY))
def _(vtt: Vtt, who: str, history: str):
    page = vtt.chamber_page(who)
    consume_history_step(vtt, page, history, lambda: press_history_shortcut(page, history))


@when(rx("{who} requests {history}", who=WHO(), history=HISTORY))
def _(vtt: Vtt, who: str, history: str):
    press_history_shortcut(vtt.chamber_page(who), history)


@when(rx("{who} presses undo in the second tab", who=WHO()))
def _(vtt: Vtt, who: str):
    first, second = vtt.chamber_page(who), vtt.chamber_page(SECOND_TAB)
    first.settle()
    expect_depth_at_least(first, "undo", 1)
    second.undo()
    second.barrier()
    first.barrier()
    assert second.undo_depth() == 0, f"the second tab has undo depth {second.undo_depth()}"
    assert first.undo_depth() >= 1, f"the second tab's undo consumed {who}'s own history: depth {first.undo_depth()}"


@when(rx("{who} presses Ctrl+Z", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    if page.note_editing():
        page.settle()
        page.press_key("Control+Z")
        page.settle()
    else:
        consume_history_step(vtt, page, "undo", lambda: page.press_key("Control+Z"))


@when(rx("{who} presses Ctrl+Shift+Z", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    consume_history_step(vtt, page, "redo", lambda: page.press_key("Control+Shift+Z"))


@when(rx("{who} reloads the page", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.chamber_page(who).reload()


@given(rx("{who} opened {nick} for editing", who=WHO(), nick=QUOTED("nick")))
@when(rx("{who} opens {nick} for editing", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    vtt.chamber_page(who).open_note_for_editing(vtt.objects.id_of(nick))


@given(rx("{who} typed {text}", who=WHO(), text=QUOTED("text")))
@when(rx("{who} types {text}", who=WHO(), text=QUOTED("text")))
def _(vtt: Vtt, who: str, text: str):
    vtt.chamber_page(who).edit_note_text(text)


@when(rx("{who} makes {n} separate edits", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    page = vtt.chamber_page(who)
    page.place_note("Edited")
    object_id = vtt.objects.id_of("Edited")
    left, top = page.render_corners(object_id)[0]
    for index in range(n - 1):
        shift = EDIT_STRIDE if index % 2 == 0 else 0
        page.drag_object(object_id, anchor_to=(left + shift, top))
    page.settle()
    expect_eventually(lambda: len(page.sent_ops(since_mark=False)) >= n, RECEIVE_SECONDS, f"{who} sending {n} ops")


@then(rx("{who}'s {history} depth is {n}", who=WHO(), history=HISTORY, n=INT("n")))
def _(vtt: Vtt, who: str, history: str, n: int):
    page = vtt.chamber_page(who)
    page.barrier()
    expect_eventually(lambda: history_depth(page, history) == n, RECEIVE_SECONDS, f"{who}'s {history} depth being {n}")


@then(rx("{nick} remains on {who}'s board", nick=QUOTED("nick"), who=WHO()))
def _(vtt: Vtt, nick: str, who: str):
    expect_still_shown(vtt, who, nick)


@then(rx("{who}'s last op sent is a revert of the op that placed {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = vtt.chamber_page(who)
    object_id = vtt.objects.id_of(nick)
    placed = [r["seq"] for r in answered_ops(page) if any(op["type"] == "add" and op["object"]["id"] == object_id for op in objs.flattened([r["body"]]))]
    assert placed, f"{who} sent no applied op placing {nick!r}"
    expect_last_sent_revert(page, lambda: placed[-1], f"the op that placed {nick!r}")


def ops_sent_once(page: Chamber) -> list[tuple[dict, int | None]]:
    """Each op this tab sent, once however often it was resent, oldest first, with the seq it applied as."""
    sent: dict[str, tuple[dict, int | None]] = {}
    for request in page.sent_requests(since_mark=False):
        if request["kind"] != "op":
            continue
        op_id = request["body"]["op_id"]
        answered = sent[op_id][1] if op_id in sent else None
        sent[op_id] = (request["body"], request["seq"] if request["seq"] is not None else answered)
    return list(sent.values())


@then(rx("{who}'s last op sent is a revert of the {history}", who=WHO(), history=HISTORY))
def _(vtt: Vtt, who: str, history: str):
    page = vtt.chamber_page(who)

    def previous_revert_seq() -> int | None:
        reverts = [seq for op, seq in ops_sent_once(page)[:-1] if op.get("type") == "revert"]
        return reverts[-1] if reverts else None

    expect_last_sent_revert(page, previous_revert_seq, f"the revert its {history} sent")


@given("the connection returned")
def _(vtt: Vtt):
    page = sole_page(vtt)
    before = page.snapshots_received()
    page.restore_connection()
    expect_eventually(lambda: page.snapshots_received() > before, RECEIVE_SECONDS, "the resync snapshot arriving")
    expect_eventually(lambda: not page.disconnected_banner_visible(), RECEIVE_SECONDS, "the disconnected banner going")
    page.settle()


def expect_new_op_applied(page: Chamber, before: int, what: str) -> None:
    """The newest op `page` sent, after the `before` it had sent, was answered with a seq."""
    page.settle()
    sent = ops_sent_once(page)
    assert len(sent) > before, f"{page.name} sent no op for {what}"
    op, seq = sent[-1]
    assert seq is not None, f"the server did not apply {what}: {op}"


@given(rx("{who} placed a note {nick}, which the server applied", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = vtt.chamber_page(who)
    before = len(ops_sent_once(page))
    page.place_note(nick)
    expect_new_op_applied(page, before, f"the op placing {nick!r}")


@given(rx("{who} pressed undo, which the server applied", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    page.settle()
    expect_depth_at_least(page, "undo", 1)
    before = len(ops_sent_once(page))
    page.undo()
    expect_new_op_applied(page, before, "the undo")


@then(rx("{nick} is back on {who}'s board", nick=QUOTED("nick"), who=WHO()))
def _(vtt: Vtt, nick: str, who: str):
    expect_still_shown(vtt, who, nick)


@then("that op has a new op id")
def _(vtt: Vtt):
    sent = vtt.chamber_page("Alice").sent_ops(since_mark=False)
    assert sent, "Alice sent no op"
    *earlier, last = sent
    known = {op["op_id"] for op in earlier}
    assert last["op_id"], f"the op carries no op id: {last}"
    assert last["op_id"] not in known, f"the op reuses the op id {last['op_id']} of an earlier op"


@given(rx("the line {nick} sorts before the note {other} by id", nick=QUOTED("nick"), other=QUOTED("other")))
def _(vtt: Vtt, nick: str, other: str):
    shared = objs.new_id()[1:]
    vtt.objects.adopt(nick, "0" + shared)
    vtt.objects.adopt(other, "f" + shared)


@given(rx("{who} selected every note", who=WHO()))
def _(vtt: Vtt, seeded_notes: SeededNotes, who: str):
    assert seeded_notes.ids, "no notes were seeded"
    vtt.chamber_page(who).select(seeded_notes.ids)


@then(rx("every note is back in {who}'s model with its text", who=WHO()))
def _(vtt: Vtt, seeded_notes: SeededNotes, who: str):
    page = vtt.chamber_page(who)

    def missing() -> list[str]:
        model = page.model_objects()
        return [note_id for note_id in seeded_notes.ids if len((model.get(note_id) or {}).get("props", {}).get("text", "")) != seeded_notes.characters]

    expect_eventually(lambda: not missing(), RECEIVE_SECONDS, f"every note back in {who}'s model with its {seeded_notes.characters} characters of text")


@then(rx("the image {nick} loads successfully", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str):
    page = vtt.chamber_page("Alice")
    object_id = vtt.objects.id_of(nick)
    file = vtt.objects.object(nick)["props"]["file"]
    restored = lambda: ((page.model_object(object_id) or {}).get("props") or {}).get("file")
    expect_eventually(lambda: restored() == file, RECEIVE_SECONDS, f"{nick!r} back in Alice's model with its original file")
    expect_eventually(lambda: page.image_loaded(file), RECEIVE_SECONDS, f"the image file of {nick!r} loading in Alice's page")
    fetched = page.fetch_image(file)
    assert fetched["status"] == 200 and fetched["content_type"].startswith("image/"), f"fetching {file} answered {fetched}"
    failed = page.image_failures(file)
    assert not failed, f"the image file of {nick!r} failed to load: {failed}"


@then(rx("{nick} has no decorations in {who}'s model", nick=QUOTED("nick"), who=WHO()))
def _(vtt: Vtt, nick: str, who: str):
    page = vtt.chamber_page(who)
    object_id = vtt.objects.id_of(nick)

    def undecorated() -> bool:
        found = page.model_object(object_id)
        return found is not None and not found.get("props", {}).get("decorations")

    expect_eventually(undecorated, RECEIVE_SECONDS, f"{nick!r} without decorations in {who}'s model")
    assert page.redo_depth() == 1, f"{who}'s redo depth is {page.redo_depth()}, expected the undone decoration toggle"
