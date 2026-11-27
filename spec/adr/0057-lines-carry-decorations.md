# 0057. Lines carry decorations

- **Status:** Proposed
- **Date:** 2026-11-27

## Context

On an overland map in the style of Cairn, path kinds are told apart by convention: a road drawn as two parallel rails, a trail or border crossed by short ticks. Weight, dash and ink (ADR 0049) cannot imitate either. A prototype drew both as overlays on the existing curve, and the user chose ticks near the ends over a single tick at the middle, which shared the label's default position. Every member must see the same path kind, so the choice is a prop, and the line prop set is part of the wire format (`add` and `update` ops, snapshots, events, delete effects) and of the storage format (the stored props JSON of each line), so extending it is a format change.

## Decision

A line MAY carry `decorations`, a list of distinct values from the closed enum `double` | `crossed` ([OBJ-14], [OBJ-14d]).

- The prop is optional, like `bends`: missing means none. A client never sends an empty list; the server accepts one as none and never stores or sends it, so an undecorated line keeps exactly the prop set it had before this change.
- The server holds the decorations as a set and lists them in enum order, `double` then `crossed`, whatever order the op gave ([OBJ-14e]). A client sends them in that order too, so its own echo matches what it sent.
- An unknown value, a list that is not an array, or an element that is not a string is refused with `invalid_payload` under [OPS-10o]; a value named twice is refused with `invalid_payload` under [OPS-13].
- Every value is an independent overlay on the line's stroke and may combine with any other. A future style that excludes another one is its own prop, not a decoration.
- Stored lines are not migrated. The store decodes the prop leniently: a stored line without it loads undecorated, as do older snapshots and board copies.
- The rails and ticks are geometry derived in the client from the drawn path ([ARCH-10]); the server stores and validates the list, never geometry. Their sizes and positions are look, kept as client constants and reviewed through screenshots; the spec fixes only their structure ([LINE-8], [LINE-8b], [LINE-9]).
- The board offers one checkbox per value, `double` and `crossed`, on a selected line and in the line tool's options ([UI-79], [UI-33b]); the enum is a wire shape, not a picker.

## Alternatives

- **Two booleans, `double` and `crossed`.** As simple for today's two values, but each further path kind would add another prop and another record. Rejected by the user for a list of enum values.
- **Required, possibly empty, like note `wrap` (ADR 0046).** A stale tab's edit and a board copy made before the deploy would be refused once with a notice instead of silently dropping decorations, but every line would grow `"decorations": []` and old copies would stop pasting. Rejected.
- **Accepting a repeated value and keeping it once.** Lenient, but an op would mean something other than what it says. Rejected for strict validation, like every other prop.
- **A third style picker or enum (`plain` | `double` | `crossed`).** The two styles combine, so an exclusive picker would need a value per combination. Rejected.
- **One tick at the middle of the path.** Read cleanly on long trails, but sat under a label at its default midpoint. Rejected by the user.

## Consequences

Members can draw roads and ticked paths that read the same on every board, and a new overlay style is one enum value away. The store must keep decoding line props leniently. A tab loaded before the deploy that edits a decorated line's props replaces them wholesale ([OPS-3b]) and silently drops its decorations, which other members see; a reload fixes the tab. Two members editing one line resolve last-write-wins on the whole prop set, so a checkbox toggle can undo another member's dash change, as ADR 0049 already accepts. Hit-testing, marquee selection and attachment still use the centre path, so the outer tips of a tick are not click targets.
