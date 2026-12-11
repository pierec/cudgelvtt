import spec
import spec_coverage as sc
import step_lint

SPEC_TEXT = """## ROOM

- [ROOM-1] First statement.
- [ROOM-1b] Second
  continues here.
- [ROOM-6] (tombstone) withdrawn: gone ([ROOM-6c]).

  | table | after blank |

- [FRAME-1] Frame.
  | [MEM-1a] | quota |

- [SYNC-1] Entry.
- *(informative)* a note right after.
"""

TESTING_TEXT = """# T

## Adding steps

- one

## Step conventions

- two

## Browser harness

- three
"""


def entries() -> list[sc.SpecEntry]:
    return sc.parse_entries(SPEC_TEXT)


def test_parse_entries_joins_continuation_lines_and_stops_at_blank() -> None:
    parsed = {e.id: e for e in entries()}

    assert parsed["ROOM-1b"].text == "- [ROOM-1b] Second\n  continues here."
    assert parsed["ROOM-1b"].line == 4
    assert "table" not in parsed["ROOM-6"].text


def test_parse_entries_ends_an_entry_at_the_next_list_item() -> None:
    parsed = {e.id: e for e in entries()}

    assert parsed["SYNC-1"].text == "- [SYNC-1] Entry."


def test_parse_entries_flags_tombstones() -> None:
    parsed = {e.id: e for e in entries()}

    assert parsed["ROOM-6"].tombstone
    assert not parsed["ROOM-1"].tombstone


def test_parse_entries_reads_table_row_entries() -> None:
    assert "MEM-1a" in {e.id for e in entries()}


def test_match_entries_expands_globs_and_reports_unknown() -> None:
    matched, unknown = spec.match_entries(["ROOM-1*", "NOPE-1", "ROOM-1"], entries())

    assert [e.id for e in matched] == ["ROOM-1", "ROOM-1b"]
    assert unknown == ["NOPE-1"]


def test_conventions_return_only_the_convention_sections() -> None:
    text = spec.conventions(TESTING_TEXT)

    assert "- one" in text and "- two" in text
    assert "three" not in text


def test_failed_lines_list_only_failures_with_ids() -> None:
    scenarios = [sc.Scenario("a.feature", "Bad", ["OPS-1", "http"], 7), sc.Scenario("a.feature", "Good", ["OPS-2", "http"], 9)]
    results = {("a.feature", "Bad"): "FAIL", ("a.feature", "Good"): "PASS"}

    assert spec.failed_lines(scenarios, results) == ["FAIL tests/features/a.feature:7 Bad [OPS-1]"]


def test_scenario_lines_report_status_and_location() -> None:
    scenarios = [sc.Scenario("a.feature", "Bad", ["OPS-1", "http"], 7)]

    assert spec.scenario_lines("OPS-1", scenarios, {}) == ["  NOT RUN tests/features/a.feature:7 Bad"]
    assert spec.scenario_lines("OPS-9", scenarios, {}) == ["  (no scenarios)"]


def test_find_entries_requires_every_word_in_any_case() -> None:
    assert [e.id for e in spec.find_entries("SECOND continues", entries())] == ["ROOM-1b"]
    assert spec.find_entries("second nope", entries()) == []


def test_outline_entries_match_the_section_prefix() -> None:
    assert [e.id for e in spec.outline_entries("room", entries())] == ["ROOM-1", "ROOM-1b", "ROOM-6"]


def test_summary_line_counts_scenarios_and_truncates() -> None:
    entry = sc.SpecEntry("ROOM-1", 3, "- [ROOM-1] " + "word " * 50)
    scenarios = [sc.Scenario("a.feature", "A", ["ROOM-1", "http"], 1)]
    line = spec.summary_line(entry, scenarios)

    assert line.startswith("ROOM-1  [1]  word word")
    assert line.endswith("…")
    assert len(line) < 170


def test_testing_sections_list_headings_or_print_a_match() -> None:
    assert spec.testing_sections(TESTING_TEXT, "").splitlines() == ["Adding steps", "Step conventions", "Browser harness"]
    assert "- three" in spec.testing_sections(TESTING_TEXT, "harness")
    assert spec.testing_sections(TESTING_TEXT, "nope") == ""


def test_find_entries_match_word_starts_not_inner_text() -> None:
    assert spec.find_entries("ntinues", entries()) == []
    assert [e.id for e in spec.find_entries("contin", entries())] == ["ROOM-1b"]


def step_definitions() -> list[step_lint.Definition]:
    root = str(step_lint.ROOT)
    return [
        step_lint.Definition("when", "{who} adds a note {nick} at {at}", f"{root}/tests/steps/steps_b.py", 20),
        step_lint.Definition("given", "a Chamber with a note", f"{root}/tests/steps/steps_a.py", 5),
        step_lint.Definition("then", "the board shows no notes", f"{root}/tests/steps/steps_a.py", 9),
        step_lint.Definition(None, "everything is fine", f"{root}/tests/steps/steps_a.py", 30),
    ]


def test_step_lines_match_every_word_at_word_start_ignoring_case() -> None:
    lines = spec.step_lines("CHAMBER note", step_definitions())

    assert lines == ["tests/steps/steps_a.py:5  @given  a Chamber with a note"]


def test_step_lines_ignore_word_endings_inside_words() -> None:
    assert spec.step_lines("otes", step_definitions()) == []


def test_step_lines_list_by_file_and_line_with_the_keyword() -> None:
    lines = spec.step_lines("note", step_definitions())

    assert lines == [
        "tests/steps/steps_a.py:5  @given  a Chamber with a note",
        "tests/steps/steps_a.py:9  @then  the board shows no notes",
        "tests/steps/steps_b.py:20  @when  {who} adds a note {nick} at {at}",
    ]


def test_step_lines_mark_a_definition_of_any_keyword() -> None:
    assert spec.step_lines("fine", step_definitions()) == ["tests/steps/steps_a.py:30  @step  everything is fine"]
