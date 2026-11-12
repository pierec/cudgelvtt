"""Step definitions: line."""

from pytest_bdd import when

from steps.rx import POINT, QUOTED, WHO, rx
from steps.steps_common import END_WORD, DRAG_INTERMEDIATE
from steps.vtt import Vtt


@when(rx("{who} drags the {which} end of {nick} to {to}", who=WHO(), which=END_WORD, nick=QUOTED("nick"), to=POINT()))
def _(vtt: Vtt, who: str, which: str, nick: str, x: float, y: float):
    vtt.chamber_page(who).drag_line_end(vtt.objects.id_of(nick), which, (x, y), intermediate=DRAG_INTERMEDIATE)  # type: ignore[arg-type]
