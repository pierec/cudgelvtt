"""Step definitions: ui, and the single `@ui` scenarios of cham, mem, ops and pres."""

import re
from collections.abc import Callable
from typing import Any

import pytest
from pytest_bdd import given, then, when

from steps import objects as objs
from steps.chamber import Chamber
from steps.harness import ECHO_TOLERANCE, approx, expect_eventually
from steps.members import ChamberAccess
from steps.rx import ENUM, INT, NUM, POINT, QUOTED, SIZE, WHO, rx
from steps.steps_common import LOST_SOUL, RECEIVE_SECONDS, sole_page
from steps.vtt import VISITOR, Vtt

JSON = dict[str, Any]
Point = tuple[float, float]

FULL_ZOOM = 1.0
ZOOM_TOLERANCE = 1e-6
OBOL = re.compile(r"\b[2-9A-HJKMNP-Z]{8}-[2-9A-HJKMNP-Z]{9}\b")
TOOL = ENUM("tool", "select", "pan", "room", "shape", "corridor", "note", "door", "image")
KIND = ENUM("kind", "room", "shape")
ARTICLE = ENUM("article", "a", "an")
SEAM_MEMBER = ENUM("member", "model", "renderList", "worldToScreen", "notices", "undoDepth", "redoDepth", "selection", "tool", "view", "snapping")
PAN_METHODS = {"space-drag": "space-drag", "a middle-drag": "middle-drag"}
WRONG_OBOL = "WRONG0000"
OTHER_CHAMBER_NAME = "Elsewhere"
QUIET_SECONDS = 0.5


@pytest.fixture
def ui_memo() -> JSON:
    """Values a `When` or `Given` records for a later `Then` of the same scenario."""
    return {}


def page_of(vtt: Vtt, who: str) -> Chamber:
    return vtt.chamber_page(who)


def expect_model(page: Chamber, nick_id: str, check: Callable[[JSON], bool], what: str) -> None:
    expect_eventually(lambda: (lambda found: found is not None and check(found))(page.model_object(nick_id)), RECEIVE_SECONDS, what)


def model_has(page: Chamber, kind: str, at: Point | None = None, size: tuple[float, float] | None = None) -> bool:
    for obj in page.model_objects().values():
        if obj["kind"] != kind:
            continue
        if at is not None and not (approx(obj["x"], at[0], ECHO_TOLERANCE) and approx(obj["y"], at[1], ECHO_TOLERANCE)):
            continue
        if size is not None and not (approx(obj["w"], size[0], ECHO_TOLERANCE) and approx(obj["h"], size[1], ECHO_TOLERANCE)):
            continue
        return True
    return False


def expect_model_has(vtt: Vtt, who: str, kind: str, at: Point | None = None, size: tuple[float, float] | None = None) -> None:
    page = page_of(vtt, who)
    expect_eventually(lambda: model_has(page, kind, at, size), RECEIVE_SECONDS, f"{who}'s model containing a {kind} at {at} sized {size}")


def share_panel_content(page: Chamber) -> str:
    panel = page.loc("share_panel")
    fields = panel.locator("input, textarea").evaluate_all("(items) => items.map((item) => item.value)")
    links = panel.locator("a[href]").evaluate_all("(items) => items.map((item) => item.href)")
    return "\n".join([page.share_panel_text(), *fields, *links])


@when(rx("{who} selects the {tool} tool", who=WHO(), tool=TOOL))
def _(vtt: Vtt, who: str, tool: str):
    page_of(vtt, who).select_tool(tool)


@then(rx("the {tool} tool is active", tool=TOOL))
def _(vtt: Vtt, tool: str):
    page = sole_page(vtt)
    expect_eventually(lambda: page.tool() == tool, RECEIVE_SECONDS, f"the {tool} tool becoming active")


@when(rx("{who} scrolls the wheel over the canvas", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).wheel_over_canvas()


@given(rx("{who} zoomed the view", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    page.wheel_over_canvas()
    expect_eventually(lambda: not approx(page.view()["zoom"], FULL_ZOOM, ZOOM_TOLERANCE), RECEIVE_SECONDS, f"{who}'s zoom leaving 100%")


@when(rx("{who} clicks the zoom reset control", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).reset_zoom()


@then("the zoom level changes")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(lambda: not approx(page.view()["zoom"], FULL_ZOOM, ZOOM_TOLERANCE), RECEIVE_SECONDS, "the zoom level leaving 100%")


@then("the zoom level is 100%")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(lambda: approx(page.view()["zoom"], FULL_ZOOM, ZOOM_TOLERANCE), RECEIVE_SECONDS, "the zoom level being 100%")


@when(rx("{who} pans the view using {method}", who=WHO(), method=ENUM("method", *PAN_METHODS)))
def _(vtt: Vtt, ui_memo: JSON, who: str, method: str):
    page = page_of(vtt, who)
    ui_memo["origin"] = (page.view()["x"], page.view()["y"])
    page.pan(PAN_METHODS[method])  # type: ignore[arg-type]


@then("the view origin changes")
def _(vtt: Vtt, ui_memo: JSON):
    page = sole_page(vtt)
    before = ui_memo["origin"]

    def moved() -> bool:
        view = page.view()
        return not (approx(view["x"], before[0]) and approx(view["y"], before[1]))

    expect_eventually(moved, RECEIVE_SECONDS, f"the view origin leaving {before}")


@when(rx("{who} drags a box with the {tool} tool from {start} to {end}", who=WHO(), tool=ENUM("tool", "room", "shape"), start=POINT("sx", "sy"), end=POINT("ex", "ey")))
def _(vtt: Vtt, who: str, tool: str, sx: float, sy: float, ex: float, ey: float):
    page_of(vtt, who).drag_box(tool, (sx, sy), (ex, ey))


@then(rx("{who}'s model contains {article} {kind} at {at} sized {size}", who=WHO(), article=ARTICLE, kind=KIND, at=POINT(), size=SIZE()))
def _(vtt: Vtt, who: str, kind: str, x: float, y: float, w: float, h: float):
    expect_model_has(vtt, who, kind, (x, y), (w, h))


@then(rx("a note exists at {at} in {who}'s model", at=POINT(), who=WHO()))
def _(vtt: Vtt, x: float, y: float, who: str):
    expect_model_has(vtt, who, "note", (x, y))


@then(rx("{who}'s model contains an image", who=WHO()))
def _(vtt: Vtt, who: str):
    expect_model_has(vtt, who, "image")


@when(rx("{who} types width {width} in the popover", who=WHO(), width=NUM("width")))
def _(vtt: Vtt, who: str, width: float):
    page_of(vtt, who).set_popover_size("w", width)


@when(rx("{who} picks shape {shape} in the popover", who=WHO(), shape=QUOTED("shape")))
def _(vtt: Vtt, who: str, shape: str):
    page_of(vtt, who).pick_popover_shape(shape)


@when(rx("{who} picks a fill color in the popover", who=WHO()))
def _(vtt: Vtt, ui_memo: JSON, who: str):
    ui_memo["color"] = page_of(vtt, who).pick_popover_color()


@when(rx("{who} clicks delete in the popover", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).popover_delete()


@given(rx("a hex shape {nick} at {at} sized {size}", nick=QUOTED("nick"), at=POINT(), size=SIZE()))
def _(vtt: Vtt, nick: str, x: float, y: float, w: float, h: float):
    vtt.seed(nick, objs.shape(x=x, y=y, w=w, h=h, shape="hex"))


@then(rx("{nick} has size {size} in {who}'s model", nick=QUOTED("nick"), size=SIZE(), who=WHO()))
def _(vtt: Vtt, nick: str, w: float, h: float, who: str):
    def sized(obj: JSON) -> bool:
        return approx(obj["w"], w, ECHO_TOLERANCE) and approx(obj["h"], h, ECHO_TOLERANCE)

    expect_model(page_of(vtt, who), vtt.objects.id_of(nick), sized, f"{nick!r} sized {w} by {h} in {who}'s model")


@then(rx("{nick} has shape {shape} in {who}'s model", nick=QUOTED("nick"), shape=QUOTED("shape"), who=WHO()))
def _(vtt: Vtt, nick: str, shape: str, who: str):
    expect_model(page_of(vtt, who), vtt.objects.id_of(nick), lambda obj: obj["props"].get("shape") == shape, f"{nick!r} shaped {shape!r} in {who}'s model")


@then(rx("{nick} has the chosen color in {who}'s model", nick=QUOTED("nick"), who=WHO()))
def _(vtt: Vtt, ui_memo: JSON, nick: str, who: str):
    chosen = ui_memo["color"]
    expect_model(page_of(vtt, who), vtt.objects.id_of(nick), lambda obj: str(obj["props"].get("color", "")).lower() == chosen.lower(), f"{nick!r} colored {chosen} in {who}'s model")


@when(rx("{who} clicks points {a}, {b}, and {c} with the corridor tool", who=WHO(), a=POINT("ax", "ay"), b=POINT("bx", "by"), c=POINT("cx", "cy")))
def _(vtt: Vtt, who: str, ax: float, ay: float, bx: float, by: float, cx: float, cy: float):
    page_of(vtt, who).click_corridor_points([(ax, ay), (bx, by), (cx, cy)])


@when(rx("{who} double-clicks the last placed point", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).double_click_last_corridor_point()


@then(rx("the new corridor has {n} points", n=INT("n")))
def _(vtt: Vtt, n: int):
    page = sole_page(vtt)
    object_id = page.new_object_id()
    expect_model(page, object_id, lambda obj: obj["kind"] == "corridor" and len(obj["props"]["points"]) == n, f"the new corridor having {n} points")


@then(rx("the new corridor's endpoints are at {first} and {last}", first=POINT("fx", "fy"), last=POINT("lx", "ly")))
def _(vtt: Vtt, fx: float, fy: float, lx: float, ly: float):
    page = sole_page(vtt)
    object_id = page.new_object_id()

    def at_endpoints() -> bool:
        start, end = page.render_endpoint(object_id, 0), page.render_endpoint(object_id, -1)
        return all(approx(a, b) for a, b in zip([*start, *end], [fx, fy, lx, ly]))

    expect_eventually(at_endpoints, RECEIVE_SECONDS, f"the new corridor running from ({fx}, {fy}) to ({lx}, {ly})")


@when(rx("{who} clicks {at} with the note tool", who=WHO(), at=POINT()))
def _(vtt: Vtt, who: str, x: float, y: float):
    page_of(vtt, who).click_with_tool("note", (x, y))


@then("the note editor is open")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(page.note_editor_visible, RECEIVE_SECONDS, "the note editor opening")


@when(rx("{who} double-clicks {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page_of(vtt, who).double_click_object(vtt.objects.id_of(nick))


@when(rx("{who} edits {nick} typing {text}", who=WHO(), nick=QUOTED("nick"), text=QUOTED("text")))
def _(vtt: Vtt, who: str, nick: str, text: str):
    page = page_of(vtt, who)
    page.double_click_object(vtt.objects.id_of(nick))
    page.edit_note_text(text)


@when(rx("{who} finishes editing", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    expect_eventually(page.note_editor_visible, RECEIVE_SECONDS, f"{who}'s note editor being open to finish")
    page.press_key("Escape")
    expect_eventually(lambda: not page.note_editor_visible(), RECEIVE_SECONDS, f"{who}'s note editor closing")
    page.settle()


@when(rx("{who} drags the {handle} handle of {nick} to {to}", who=WHO(), handle=ENUM("handle", "top-left", "top-right", "bottom-right", "bottom-left"), nick=QUOTED("nick"), to=POINT()))
def _(vtt: Vtt, who: str, handle: str, nick: str, x: float, y: float):
    page_of(vtt, who).drag_handle(vtt.objects.id_of(nick), handle, (x, y))


@then("one upload was sent before exactly 1 op")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(lambda: any(r["kind"] == "op" for r in page.sent_requests()), RECEIVE_SECONDS, "the image add being sent")
    page.barrier()
    requests = [r for r in page.sent_requests() if r["kind"] in ("upload", "op")]
    uploads = [r for r in requests if r["kind"] == "upload"]
    ops = [r for r in requests if r["kind"] == "op"]
    assert len(uploads) == 1 and len(ops) == 1, f"expected 1 upload and 1 op, sent {[r['kind'] for r in requests]}"
    assert uploads[0]["end"] is not None and uploads[0]["end"] <= ops[0]["start"], "the op was sent before the upload finished"


@when(rx("{who} clicks {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page_of(vtt, who).click_object(vtt.objects.id_of(nick))


@when(rx("{who} shift-clicks {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page_of(vtt, who).click_object(vtt.objects.id_of(nick), shift=True)


@when(rx("{who} presses Del", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).delete_selection()


@then(rx("the selection is {names}", names=QUOTED("names")))
def _(vtt: Vtt, names: str):
    page = sole_page(vtt)
    expected = sorted(vtt.objects.id_of(nick) for nick in names.split(", "))
    expect_eventually(lambda: sorted(page.selection()) == expected, RECEIVE_SECONDS, f"the selection being {names}")


@then("snapping is on")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(page.snapping, RECEIVE_SECONDS, "snapping being on")


@when(rx("{who} turns snapping off", who=WHO()))
@given(rx("{who} turned snapping off", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    page.set_snapping(False)
    expect_eventually(lambda: not page.snapping(), RECEIVE_SECONDS, f"{who}'s snapping turning off")


@then(rx("snapping is on for {who}", who=WHO()))
def _(vtt: Vtt, who: str):
    others = [page for name, page in vtt.chamber_pages.items() if name != who]
    assert any(not page.snapping() for page in others), "no other member has snapping off, so locality is not exercised"
    for page in vtt.chamber_pages.values():
        page.barrier()
    assert page_of(vtt, who).snapping(), f"snapping is off for {who}"


@when(rx("{who} drags {nick} so its anchor lands at {to}", who=WHO(), nick=QUOTED("nick"), to=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    page_of(vtt, who).drag_object(vtt.objects.id_of(nick), anchor_to=(x, y))


@then(rx("{who}'s top bar shows {name}", who=WHO(), name=QUOTED("name")))
def _(vtt: Vtt, who: str, name: str):
    page = page_of(vtt, who)
    expect_eventually(lambda: page.chamber_name() == name, RECEIVE_SECONDS, f"{who}'s top bar showing {name!r}")


@when(rx("{who} sets the grid period to {period} in the top bar", who=WHO(), period=NUM("period")))
def _(vtt: Vtt, who: str, period: float):
    page_of(vtt, who).set_grid_period(period)


@then(rx("{who}'s grid period is {period}", who=WHO(), period=NUM("period")))
def _(vtt: Vtt, who: str, period: float):
    page = page_of(vtt, who)
    expect_eventually(lambda: approx(page.grid_period(), period, ECHO_TOLERANCE), RECEIVE_SECONDS, f"{who}'s grid period being {period}")


@when(rx("{who} opens the share panel", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).open_share_panel()


@then("the share panel shows the chamber URL")
def _(vtt: Vtt):
    page = sole_page(vtt)
    path = vtt.current_chamber.path
    expect_eventually(lambda: path in share_panel_content(page), RECEIVE_SECONDS, f"the share panel showing {path}")


@then("the share panel does not contain the obol")
def _(vtt: Vtt):
    page = sole_page(vtt)
    path = vtt.current_chamber.path
    content = expect_eventually(lambda: share_panel_content(page) if path in share_panel_content(page) else None, RECEIVE_SECONDS, "the share panel finishing rendering")
    assert vtt.current_chamber.secret.lower() not in content.lower(), "the share panel shows the obol"
    tokens = OBOL.findall(content)
    assert not tokens, f"the share panel shows obol-like token(s): {tokens}"


@given("a visitor on the landing page")
def _(vtt: Vtt):
    vtt.chamber_pages[VISITOR] = Chamber.open_landing(vtt, VISITOR)


@when("the visitor creates a chamber")
def _(vtt: Vtt):
    vtt.chamber_page(VISITOR).create_chamber_from_landing()


@then("the obol is displayed")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(lambda: OBOL.search(page.obol_text()), RECEIVE_SECONDS, "an obol appearing in the obol region")


@then("a warning says it cannot be shown again")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(page.obol_warning_visible, RECEIVE_SECONDS, "the obol warning appearing")


@given("a visitor shown the obol of a new chamber")
def _(vtt: Vtt):
    page = Chamber.open_landing(vtt, VISITOR)
    vtt.chamber_pages[VISITOR] = page
    page.create_chamber_from_landing()
    expect_eventually(lambda: OBOL.search(page.obol_text()), RECEIVE_SECONDS, "an obol appearing in the obol region")


@when("the visitor copies the obol")
def _(vtt: Vtt):
    vtt.chamber_page(VISITOR).copy_obol()


@then("the clipboard holds the shown obol")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    shown = OBOL.search(page.obol_text())
    assert shown, f"no obol in the obol region: {page.obol_text()!r}"
    expect_eventually(lambda: page.clipboard_text() == shown.group(0), RECEIVE_SECONDS, f"the clipboard holding exactly {shown.group(0)}")


@given("a visitor on the join form of a chamber")
def _(vtt: Vtt):
    vtt.ensure_chamber()
    vtt.chamber_pages[VISITOR] = Chamber.open_join_form(vtt, VISITOR)


@when("the visitor enters a wrong obol")
def _(vtt: Vtt):
    assert vtt.current_chamber.obol != WRONG_OBOL
    vtt.chamber_page(VISITOR).submit_join(WRONG_OBOL)


@when("the visitor enters the obol of another chamber")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    other = vtt.visitor.create_chamber(OTHER_CHAMBER_NAME)
    assert other.status == 201, f"chamber creation failed: {other.status} {other.text}"
    created = other.json
    vtt.chambers.append(ChamberAccess(created["id"], created["obol"], created["url"], OTHER_CHAMBER_NAME))
    page.submit_join(created["obol"])


@then("the visitor has not joined the other chamber")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    others = [chamber for chamber in vtt.chambers if chamber != vtt.current_chamber]
    assert len(others) == 1, f"expected one other chamber, found {len(others)}"
    other_path = others[0].path
    page.page.wait_for_timeout(QUIET_SECONDS * 1000)
    assert page.path == vtt.current_chamber.path, f"the visitor's tab moved to {page.path}"
    held = [c for c in page.context.cookies() if c["path"] == other_path]
    assert not held, f"the visitor holds a session cookie for {other_path}: {held}"


@then("a join failure message is visible")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(page.join_failure_visible, RECEIVE_SECONDS, "the join failure message appearing")


@when("the visitor joins with the obol of Alice's chamber")
def _(vtt: Vtt):
    assert "Alice" in vtt.chamber_pages, "Alice has no chamber"
    vtt.chamber_page(VISITOR).submit_landing_join(vtt.current_chamber.obol)


@then("the visitor is on the board of Alice's chamber")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    path = vtt.current_chamber.path
    expect_eventually(lambda: page.path == path, RECEIVE_SECONDS, f"the visitor reaching {path}")
    expect_eventually(page.board_shown, RECEIVE_SECONDS, "the board shell showing instead of the join form")


@when("the visitor enters the obol")
def _(vtt: Vtt):
    vtt.chamber_page(VISITOR).submit_join(vtt.current_chamber.obol)


@given("the visitor entered the obol")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    page.submit_join(vtt.current_chamber.obol)
    expect_eventually(page.board_shown, RECEIVE_SECONDS, "the board shell showing after entering the obol")


@then("the name prompt is visible")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(page.name_prompt_visible, RECEIVE_SECONDS, "the name prompt appearing")


@when(rx("the visitor answers the name prompt with {name}", name=QUOTED("name")))
def _(vtt: Vtt, name: str):
    vtt.chamber_page(VISITOR).answer_name_prompt(name)


@then("the name prompt shows a refusal")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(page.name_prompt_refusal_visible, RECEIVE_SECONDS, "the name prompt showing a refusal")
    assert page.name_prompt_visible(), "the name prompt closed after the refusal"


@when("the visitor dismisses the name prompt")
def _(vtt: Vtt):
    vtt.chamber_page(VISITOR).dismiss_name_prompt()


@given(rx("a visitor who took the name {name} in another chamber", name=QUOTED("name")))
def _(vtt: Vtt, name: str):
    created = vtt.visitor.create_chamber(OTHER_CHAMBER_NAME)
    assert created.status == 201, f"chamber creation failed: {created.status} {created.text}"
    other = created.json
    page = Chamber.open_join_form(vtt, VISITOR, f"/c/{other['id']}")
    vtt.chamber_pages[VISITOR] = page
    page.submit_join(other["obol"])
    page.answer_name_prompt(name)
    expect_eventually(lambda: not page.name_prompt_visible(), RECEIVE_SECONDS, "the name prompt closing")


@given("the visitor is on the join form of Alice's chamber")
def _(vtt: Vtt):
    assert "Alice" in vtt.chamber_pages, "Alice has no chamber"
    page = vtt.chamber_page(VISITOR)
    page.visit(vtt.current_chamber.path)
    expect_eventually(lambda: page.loc("join.obol").is_visible(), RECEIVE_SECONDS, "the join form of Alice's chamber showing")


@then("the visitor sees no name prompt")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(page.board_shown, RECEIVE_SECONDS, "the board shell showing")
    page.await_snapshot()
    page.page.wait_for_timeout(QUIET_SECONDS * 1000)
    assert not page.name_prompt_visible(), "the name prompt is visible"


@when(rx("{who} renames on the board to {name}", who=WHO(), name=QUOTED("name")))
def _(vtt: Vtt, who: str, name: str):
    page_of(vtt, who).rename_on_board(name)


@when(rx("{who}'s connection is lost", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).lose_connection()


@given(rx("{who}'s connection was lost", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    page.lose_connection()
    expect_eventually(page.disconnected_banner_visible, RECEIVE_SECONDS, f"{who}'s disconnected banner appearing")


@then("the disconnected banner is visible")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(page.disconnected_banner_visible, RECEIVE_SECONDS, "the disconnected banner appearing")


@when("the connection returns with the snapshot delayed")
def _(vtt: Vtt):
    sole_page(vtt).restore_connection(hold_snapshot=True)


@then("the resyncing indicator is visible")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(page.resyncing_visible, RECEIVE_SECONDS, "the resyncing indicator appearing")


@given(rx("a chamber named {name} joined by {who}", name=QUOTED("name"), who=WHO()))
def _(vtt: Vtt, name: str, who: str):
    reply = vtt.create_chamber(name)
    assert reply.status == 201, f"chamber creation failed: {reply.status} {reply.text}"
    vtt.joined(who)


@then(rx("the page contains no unescaped {markup}", markup=QUOTED("markup")))
def _(vtt: Vtt, markup: str):
    assert vtt.last_page is not None, "no chamber page was fetched over HTTP"
    html = vtt.last_page.text
    assert "alert(1)" in html, "the chamber name does not appear in the page at all"
    assert markup not in html, f"the page contains the raw markup {markup!r}"


@when(rx("a member with display name {name} joins", name=QUOTED("name")))
def _(vtt: Vtt, name: str):
    member = Chamber.open(vtt, "Bob", display_name=name)
    vtt.chamber_pages["Bob"] = member
    alice = page_of(vtt, "Alice")
    expect_eventually(lambda: name in alice.roster(), RECEIVE_SECONDS, "Alice's roster listing the new member")


@when(rx("that member labels a room {label}", label=QUOTED("label")))
def _(vtt: Vtt, label: str):
    member = page_of(vtt, "Bob")
    member.drag_box("room", (100, 100), (300, 200))
    member.select([member.new_object_id()])
    member.set_popover_label(label)
    member.settle()
    alice = page_of(vtt, "Alice")
    expect_eventually(
        lambda: any(o["kind"] == "room" and o["props"].get("label") == label for o in alice.model_objects().values()),
        RECEIVE_SECONDS,
        "Alice's model receiving the labelled room",
    )


@then("the page has not run injected markup")
def _(vtt: Vtt):
    ran = [name for name, page in vtt.chamber_pages.items() if page.injected_markup_ran()]
    assert not ran, f"injected markup ran in the page of {ran}"


@then(rx("window.__vtt exposes {member}", member=SEAM_MEMBER))
def _(vtt: Vtt, member: str):
    page = sole_page(vtt)
    expect_eventually(lambda: page.seam_member_exposed(member), RECEIVE_SECONDS, f"window.__vtt exposing {member}")


@then(rx("{who}'s roster shows {name} and the visitor's lost-soul name", who=WHO(), name=QUOTED("name")))
def _(vtt: Vtt, who: str, name: str):
    page = vtt.chamber_page(who)

    def shown() -> bool:
        roster = page.roster()
        others = [entry for entry in roster if entry != name]
        return len(roster) == 2 and len(others) == 1 and LOST_SOUL.fullmatch(others[0]) is not None

    expect_eventually(shown, RECEIVE_SECONDS, f"{who}'s roster showing {name!r} and a lost-soul name")
