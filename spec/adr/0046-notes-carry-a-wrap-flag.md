# 0046. Notes carry a wrap flag

- **Status:** Accepted
- **Date:** 2026-11-16

## Context

Members want character sheets on the board as objects like everything else. Notes become that vehicle: their text is drawn monospace with spaces kept and a tiny markdown subset ([OBJ-9e] to [OBJ-9k]), which is a rendering change only. A sheet, though, needs its lines kept whole so aligned columns and pipe tables survive a narrow box, while a sticky note needs its sentences wrapped. No single wrapping rule serves both, so each note must say which it wants, and every member must see it the same way. That makes it a prop, and the note prop set is part of the wire format (`add` and `update` ops, snapshots, events) and of the storage format (the stored props JSON of each note), so extending it is a format change.

## Decision

A note's props become `text`, `color`, `size`, `wrap`, with `wrap` a JSON boolean ([OBJ-9]). `wrap` is required on the wire like every other prop ([OBJ-1c]): a note `add` or props `update` without it, or with a non-boolean, is rejected with `invalid_payload` ([OPS-10o]). The note tool places notes with `wrap` on ([UI-41b]); the popover toggles it with one `update` ([UI-41]); it is part of a note's style for the paintbrush ([UI-23b]) and travels with copy and paste as any prop does.

Stored notes are not migrated. Note props stored before this change lack `wrap`, and the store decodes them leniently, so they load with `wrap` on, which is how they were drawn, and are written back with it on their next change.

The markup subset is parsed by hand in the client's render layer and drawn on the canvas or through text bindings, never `{@html}`, so it adds no dependency.

## Alternatives

- **No flag: always wrap at spaces.** Sticky notes behave as before, but a sheet or table wider than its box is mangled until the box is widened. Rejected by the user in favor of a toggle.
- **No flag: never wrap.** Sheets stay intact, but a sentence typed into a small note runs off its edge, and the board disagrees with the soft-wrapping editor. Rejected.
- **Wrap only "prose" lines** (no leading spaces, no runs of spaces, no `|`). No format change, but a guess that misfires, for instance on a double space after a full stop, and is hard to state and explain. Rejected.
- **A `format` prop (`plain` | `mono`) with markup only in `mono`.** Proposed first; the user chose a single monospace format for every note.
- **`wrap` optional, missing meaning on.** It would keep working for a board copy made before the deploy and for a stale tab, but the prop set would vary between notes and between clients. Rejected for consistency with [OBJ-1c] and ADR 0045: those cases fail once with a transient notice, and a reload or a fresh copy fixes them.
- **A per-tab, unsent wrap setting.** Members would see one sheet laid out differently, so a "line 3" or a clipped cell would differ between them. Rejected.

## Consequences

A note can be a sticky note or a sheet without a second kind. A board copy holding a note made before the deploy is refused when pasted, and a note add from a stale tab is refused until it reloads. The store must keep decoding note props leniently; a stricter decoder would need a migration of stored notes first. Every existing note changes appearance once (monospace, and any stray `# `, `**` or `---` now drawn as markup), which the decision log records. The planned rename of notes to scrolls is a separate decision and record.
