"""Step definitions: the @ui rules of scale.feature."""

import re

from pytest_bdd import given, then, when

from steps import objects as objs
from steps.harness import expect_eventually
from steps.rx import QUOTED, WHO, rx
from steps.steps_common import CELL, RECEIVE_SECONDS, SCALE_KEYS, post_by_another_member, scale_of
from steps.steps_scale import FRAME_SCALES_SET, frame_scales_match
from steps.steps_ui import expect_model, page_of
from steps.vtt import JSON, Vtt

# A step line under a size field or on the ruler ([SCALE-14], [SCALE-24]) equates a cell with a scale, `⬡ = 6 mi`;
# the hex options show no other `=`.
STEP_LINE = re.compile(r"=")


def expect_last_meta(vtt: Vtt, who: str, key: str, expected: JSON | None) -> None:
    """The last op `who` sent since the scenario's `When` is a `meta` op listing `key` as `expected`."""
    page = page_of(vtt, who)

    def sent() -> bool:
        ops = page.sent_ops()
        assert ops, f"{who} sent no op"
        last = ops[-1]
        patch = last.get("patch") or {}
        assert last.get("type") == "meta" and key in patch and patch[key] == expected, f"{who}'s last op is {last!r}, expected a meta op listing {key} as {expected!r}"
        return True

    expect_eventually(sent, RECEIVE_SECONDS, f"{who} sending a meta op listing {key}")


def expect_popover_text(vtt: Vtt, who: str, text: str) -> None:
    page = page_of(vtt, who)

    def shown() -> bool:
        texts = page.popover_texts()
        assert text in texts, f"{who}'s popover shows no {text!r}; it reads {texts!r}"
        return True

    expect_eventually(shown, RECEIVE_SECONDS, f"{who}'s popover reading {text!r}")


@when(rx("another member sets the chamber's {cell} scale to {scale}", cell=CELL, scale=QUOTED("scale")))
def _(vtt: Vtt, cell: str, scale: str):
    post_by_another_member(vtt, objs.meta_op(**{SCALE_KEYS[cell]: scale_of(scale)}))


@then(rx("{who}'s scale button reads {text}", who=WHO(), text=QUOTED("text")))
def _(vtt: Vtt, who: str, text: str):
    page = page_of(vtt, who)

    def reads() -> bool:
        shown = page.scale_button_text()
        assert shown is not None, f"SCALE-25: {who}'s top bar has no chamber scale button"
        assert shown == text, f"{who}'s scale button reads {shown!r}, expected {text!r}"
        return True

    expect_eventually(reads, RECEIVE_SECONDS, f"{who}'s scale button reading {text!r}")


@given(rx("{who} opened the Chamber scale panel", who=WHO()))
@when(rx("{who} opens the Chamber scale panel", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).open_scale_panel()


@given(rx("{who} moved the keyboard focus to the scale button", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).focus_scale_button()


@then(rx("{who}'s Chamber scale panel shows square {square} and hex {hex_text}", who=WHO(), square=QUOTED("square"), hex_text=QUOTED("hex_text")))
def _(vtt: Vtt, who: str, square: str, hex_text: str):
    page = page_of(vtt, who)

    def shows() -> bool:
        assert page.scale_panel_visible(), f"{who}'s Chamber scale panel is not open"
        values = page.scale_panel_values()
        assert values == (square, hex_text), f"{who}'s Chamber scale panel holds {values!r}, expected {(square, hex_text)!r}"
        return True

    expect_eventually(shows, RECEIVE_SECONDS, f"{who}'s Chamber scale panel holding {square!r} and {hex_text!r}")


@then(rx("{who}'s Chamber scale panel is closed", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    assert page.scale_button_text() is not None, f"SCALE-25: {who}'s top bar has no chamber scale button"
    expect_eventually(lambda: not page.scale_panel_visible(), RECEIVE_SECONDS, f"{who}'s Chamber scale panel closing")


@when(rx("{who} types {text} into the Chamber scale panel's {cell} field", who=WHO(), text=QUOTED("text"), cell=CELL))
def _(vtt: Vtt, who: str, text: str, cell: str):
    page = page_of(vtt, who)
    page.fill_scale_panel_field(cell, text)
    page.settle()


@given(rx("{who} typed {text} into the Chamber scale panel's {cell} field without committing", who=WHO(), text=QUOTED("text"), cell=CELL))
def _(vtt: Vtt, who: str, text: str, cell: str):
    page_of(vtt, who).fill_scale_panel_field(cell, text, commit=False)


@when(rx("{who} commits the Chamber scale panel's {cell} field untouched", who=WHO(), cell=CELL))
def _(vtt: Vtt, who: str, cell: str):
    page = page_of(vtt, who)
    page.commit_scale_panel_field_untouched(cell)
    page.settle()


@when(rx("{who} clears the Chamber scale panel's {cell} field", who=WHO(), cell=CELL))
def _(vtt: Vtt, who: str, cell: str):
    page = page_of(vtt, who)
    page.fill_scale_panel_field(cell, "")
    page.settle()


@then(rx("{who}'s last op sets the chamber's {cell} scale to {scale}", who=WHO(), cell=CELL, scale=QUOTED("scale")))
def _(vtt: Vtt, who: str, cell: str, scale: str):
    expect_last_meta(vtt, who, SCALE_KEYS[cell], scale_of(scale))


@then(rx("{who}'s last op clears the chamber's {cell} scale", who=WHO(), cell=CELL))
def _(vtt: Vtt, who: str, cell: str):
    expect_last_meta(vtt, who, SCALE_KEYS[cell], None)


@then(rx("{who}'s frame scale fields are blank with the placeholders {square} and {hex_text}", who=WHO(), square=QUOTED("square"), hex_text=QUOTED("hex_text")))
def _(vtt: Vtt, who: str, square: str, hex_text: str):
    page = page_of(vtt, who)

    def blank() -> bool:
        fields = page.frame_scale_fields()
        assert fields == [("", square), ("", hex_text)], f"{who}'s frame scale fields hold (text, placeholder) {fields!r}, expected blank with {square!r} and {hex_text!r}"
        return True

    expect_eventually(blank, RECEIVE_SECONDS, f"{who}'s frame scale fields blank with their placeholders")


@then(rx("{who}'s frame scale fields show {square} and {hex_text}", who=WHO(), square=QUOTED("square"), hex_text=QUOTED("hex_text")))
def _(vtt: Vtt, who: str, square: str, hex_text: str):
    page = page_of(vtt, who)

    def shows() -> bool:
        texts = [text for text, _ in page.frame_scale_fields()]
        assert texts == [square, hex_text], f"{who}'s frame scale fields hold {texts!r}, expected {[square, hex_text]!r}"
        return True

    expect_eventually(shows, RECEIVE_SECONDS, f"{who}'s frame scale fields holding {square!r} and {hex_text!r}")


@when(rx("{who} types {text} into the frame's {cell} scale field", who=WHO(), text=QUOTED("text"), cell=CELL))
def _(vtt: Vtt, who: str, text: str, cell: str):
    page = page_of(vtt, who)
    page.fill_frame_scale_field(cell, text)
    page.settle()


@given(rx("{who} typed {text} into the frame's {cell} scale field without committing", who=WHO(), text=QUOTED("text"), cell=CELL))
def _(vtt: Vtt, who: str, text: str, cell: str):
    page_of(vtt, who).fill_frame_scale_field(cell, text, commit=False)


@when(rx("{who} clears the frame's {cell} scale field", who=WHO(), cell=CELL))
def _(vtt: Vtt, who: str, cell: str):
    page = page_of(vtt, who)
    page.fill_frame_scale_field(cell, "")
    page.settle()


@when(rx("{who} clicks follow chamber in the popover", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    page.follow_chamber()
    page.settle()


@then(rx("{who}'s popover reads {text}", who=WHO(), text=QUOTED("text")))
def _(vtt: Vtt, who: str, text: str):
    expect_popover_text(vtt, who, text)


@then(rx("{who}'s popover offers the follow chamber button", who=WHO()))
def _(vtt: Vtt, who: str):
    button = page_of(vtt, who).loc("popover.follow chamber")
    expect_eventually(button.is_visible, RECEIVE_SECONDS, f"{who}'s popover offering the follow chamber button")


@then(rx("{who}'s popover names the unit {unit}", who=WHO(), unit=QUOTED("unit")))
def _(vtt: Vtt, who: str, unit: str):
    expect_popover_text(vtt, who, unit)


@then(rx("{who}'s hex options name the step {step}", who=WHO(), step=QUOTED("step")))
def _(vtt: Vtt, who: str, step: str):
    expect_popover_text(vtt, who, step)


@then(rx("{who}'s hex options name no step", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    page.barrier()
    texts = page.popover_texts()
    assert texts, f"{who}'s popover is not shown"
    steps = [text for text in texts if STEP_LINE.search(text)]
    assert steps == [], f"{who}'s hex options name a step: {steps!r}"


@then(rx("{nick} sets {scales} in {who}'s model", nick=QUOTED("nick"), scales=FRAME_SCALES_SET, who=WHO()))
def _(vtt: Vtt, nick: str, square_text: str | None, hex_text: str | None, who: str):
    expect_model(page_of(vtt, who), vtt.objects.id_of(nick), lambda obj: frame_scales_match(obj.get("props", {}), square_text, hex_text), f"{nick!r} carrying the scales named in {who}'s model")


@then(rx("{who}'s board shows the legend {legend} on {nick}", who=WHO(), legend=QUOTED("legend"), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, legend: str, nick: str):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)

    def shown() -> bool:
        drawn = page.render_legend(object_id)
        assert drawn == legend, f"{who}'s board shows the legend {drawn!r} on {nick!r}, expected {legend!r}"
        return True

    expect_eventually(shown, RECEIVE_SECONDS, f"{who}'s board showing the legend {legend!r} on {nick!r}")


@then(rx("{who}'s board shows no legend on {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)
    expect_eventually(lambda: page.render_legend(object_id) is None, RECEIVE_SECONDS, f"{who}'s board showing no legend on {nick!r}")
    page.barrier()
    drawn = page.render_legend(object_id)
    assert drawn is None, f"{who}'s board shows the legend {drawn!r} on {nick!r}"


@then(rx("{who}'s ruler names the step {step}", who=WHO(), step=QUOTED("step")))
def _(vtt: Vtt, who: str, step: str):
    page = page_of(vtt, who)

    def named() -> bool:
        shown = page.ruler_step()
        assert shown == step, f"{who}'s ruler names the step {shown!r}, expected {step!r}"
        return True

    expect_eventually(named, RECEIVE_SECONDS, f"{who}'s ruler naming the step {step!r}")


@then(rx("{who}'s ruler names no step", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    page.barrier()
    shown = page.ruler_step()
    assert shown is None, f"{who}'s ruler names the step {shown!r}"


@then(rx("{who}'s ruler distance still reads {distance}", who=WHO(), distance=QUOTED("distance")))
def _(vtt: Vtt, who: str, distance: str):
    page = page_of(vtt, who)
    page.barrier()
    measurement = page.ruler_measurement()
    assert measurement is not None, f"{who} has no active ruler measurement"
    assert measurement["text"] == distance, f"{who}'s ruler reads {measurement['text']!r}, expected {distance!r}"
