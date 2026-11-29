import spec
import spec_coverage as sc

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
