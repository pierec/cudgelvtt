"""Step definitions: undo."""

from collections.abc import Callable

from pytest_bdd import given, then, when

from steps import images
from steps import objects as objs
from steps.chamber import Chamber
from steps.harness import approx, expect_eventually
from steps.rx import ENUM, INT, POINT, QUOTED, WHO, rx
from steps.steps_common import RECEIVE_SECONDS, expect_model_object, expect_still_shown, post_by_another_member, upload_recorded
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


@then(rx("{who}'s last op sent is a delete of {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = vtt.chamber_page(who)
    object_id = vtt.objects.id_of(nick)

    def last_is_delete() -> bool:
        ops = page.sent_ops()
        return bool(ops) and ops[-1]["type"] == "delete" and ops[-1]["id"] == object_id

    expect_eventually(last_is_delete, RECEIVE_SECONDS, f"{who}'s last op sent being a delete of {nick!r}")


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


@then(rx("that batch adds {names} in that order", names=QUOTED("names")))
def _(vtt: Vtt, names: str):
    page = vtt.chamber_page("Alice")
    expected = [vtt.objects.id_of(nick) for nick in names.split(", ")]

    def added() -> list[str] | None:
        ops = page.sent_ops()
        if not ops or ops[-1].get("type") != "batch":
            return None
        return [op.get("object", {}).get("id") for op in ops[-1].get("ops", []) if op.get("type") == "add"]

    expect_eventually(lambda: added() == expected, RECEIVE_SECONDS, f"Alice's last batch adding {names} in that order")
    assert added() == expected, f"Alice's last batch adds {added()}, expected {expected}"


@then(rx("that batch adds {first} before {second}", first=QUOTED("first"), second=QUOTED("second")))
def _(vtt: Vtt, first: str, second: str):
    page = vtt.chamber_page("Alice")
    expected = [vtt.objects.id_of(first), vtt.objects.id_of(second)]

    def adds_in_order() -> bool:
        ops = page.sent_ops()
        if not ops or ops[-1].get("type") != "batch":
            return False
        added = [op.get("object", {}).get("id") for op in ops[-1].get("ops", []) if op.get("type") == "add"]
        return added == expected

    expect_eventually(adds_in_order, RECEIVE_SECONDS, f"Alice's last batch adding {first!r} before {second!r}")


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
