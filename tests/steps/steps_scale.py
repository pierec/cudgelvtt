"""Step definitions: measurement scales over HTTP, and the scale phrases a member with an open board acts out on it."""

from pytest_bdd import then, when

from steps import objects as objs
from steps.harness import expect_eventually
from steps.rx import CHARACTERS, NUM, QUOTED, WHO, Fragment, rx
from steps.steps_common import CELL, RECEIVE_SECONDS, SCALE_KEYS, expect_op_event, scale_of
from steps.vtt import JSON, Vtt

# A unit as quoted text, or spelled as code points: `the characters U+0066, U+0007 and U+0074`.
UNIT = Fragment(rf'(?:"(?P<unit>[^"]*)"|the characters {CHARACTERS.regex})', CHARACTERS.casts)
# The scales a frame's props carry ([SCALE-4]): `the square scale "1.5 m"` or `no square scale`, then likewise the hex scale.
FRAME_SCALES_SET = Fragment(r'(?:the square scale "(?P<square_text>[^"]*)"|no square scale) and (?:the hex scale "(?P<hex_text>[^"]*)"|no hex scale)')


def unit_of(unit: str | None, characters: str | None) -> str:
    return unit if unit is not None else characters or ""


def frame_scales_match(props: JSON, square_text: str | None, hex_text: str | None) -> bool:
    """Whether a frame's props carry exactly the scales named, and no scale the phrase says is absent."""
    expected = {key: scale_of(text) for key, text in (("square_scale", square_text), ("hex_scale", hex_text)) if text is not None}
    carried = {key: props[key] for key in SCALE_KEYS.values() if key in props}
    return carried == expected


def expect_meta_patch(vtt: Vtt, who: str) -> JSON:
    """The patch of the first `meta` op `who` received since the scenario's `When`."""
    return expect_op_event(vtt, who, "meta").data["op"]["patch"]


@when(rx("{who} sets the chamber's {cell} scale to {scale}", who=WHO(), cell=CELL, scale=QUOTED("scale")))
def _(vtt: Vtt, who: str, cell: str, scale: str):
    if who in vtt.chamber_pages:
        page = vtt.chamber_page(who)
        page.fill_scale_panel_field(cell, scale)
        page.settle()
        return
    vtt.post_op(who, objs.meta_op(**{SCALE_KEYS[cell]: scale_of(scale)}))


@when(rx("{who} clears the chamber's {cell} scale", who=WHO(), cell=CELL))
def _(vtt: Vtt, who: str, cell: str):
    vtt.post_op(who, objs.meta_op(**{SCALE_KEYS[cell]: None}))


@when(rx("{who} sends the chamber's {cell} scale as amount {amount} and unit {unit}", who=WHO(), cell=CELL, amount=NUM("amount"), unit=UNIT))
def _(vtt: Vtt, who: str, cell: str, amount: float, unit: str | None, characters: str | None):
    vtt.post_op(who, objs.meta_op(**{SCALE_KEYS[cell]: {"amount": amount, "unit": unit_of(unit, characters)}}))


@when(rx("{who} sends {nick}'s {cell} scale as amount {amount} and unit {unit}", who=WHO(), nick=QUOTED("nick"), cell=CELL, amount=NUM("amount"), unit=UNIT))
def _(vtt: Vtt, who: str, nick: str, cell: str, amount: float, unit: str | None, characters: str | None):
    props = dict(vtt.objects.object(nick)["props"])
    props[SCALE_KEYS[cell]] = {"amount": amount, "unit": unit_of(unit, characters)}
    vtt.post_op(who, vtt.objects.update_of(nick, {"props": props}))


@then(rx("{who}'s snapshot has the chamber's scales unset", who=WHO()))
def _(vtt: Vtt, who: str):
    meta = vtt.member(who).snapshot["meta"]
    for key in SCALE_KEYS.values():
        assert key in meta and meta[key] is None, f"{who}'s snapshot meta has {key} {meta.get(key, 'absent')!r}, expected null: {meta!r}"


@then(rx("{who}'s snapshot has the chamber's {cell} scale {scale}", who=WHO(), cell=CELL, scale=QUOTED("scale")))
def _(vtt: Vtt, who: str, cell: str, scale: str):
    meta = vtt.member(who).snapshot["meta"]
    key = SCALE_KEYS[cell]
    assert meta.get(key) == scale_of(scale), f"{who}'s snapshot meta has {key} {meta.get(key, 'absent')!r}, expected {scale_of(scale)!r}"


@then(rx("{who} receives a meta op setting the {cell} scale to {scale}", who=WHO(), cell=CELL, scale=QUOTED("scale")))
def _(vtt: Vtt, who: str, cell: str, scale: str):
    patch = expect_meta_patch(vtt, who)
    key = SCALE_KEYS[cell]
    assert patch.get(key) == scale_of(scale), f"{who}'s meta op patch is {patch!r}, expected {key} {scale_of(scale)!r}"


@then(rx("{who} receives a meta op clearing the {cell} scale", who=WHO(), cell=CELL))
def _(vtt: Vtt, who: str, cell: str):
    patch = expect_meta_patch(vtt, who)
    key = SCALE_KEYS[cell]
    assert key in patch and patch[key] is None, f"{who}'s meta op patch is {patch!r}, expected {key} null"


@then(rx("{who} receives {nick} setting {scales}", who=WHO(), nick=QUOTED("nick"), scales=FRAME_SCALES_SET))
def _(vtt: Vtt, who: str, nick: str, square_text: str | None, hex_text: str | None):
    def received() -> bool:
        found = vtt.observed(who, nick)
        assert found is not None, f"{who} has not received {nick!r}"
        assert frame_scales_match(found.get("props", {}), square_text, hex_text), f"{who} received {nick!r} with props {found.get('props')!r}"
        return True

    expect_eventually(received, RECEIVE_SECONDS, f"{who} receiving {nick!r} with its scales")
