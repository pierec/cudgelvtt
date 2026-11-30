# 0064. POIs carry an icon

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

A board full of POIs reads as a field of same-looking boxes and dots: a statue, a trap and a chest differ only by their labels, which shrink when zoomed out. Members want a simple symbol on the POI itself, so a glance tells kinds apart, the way a map key does. A prototype drew six geometric symbols on POIs of every shape; the user chose filled ink silhouettes with a paper halo for rect and polygon POIs, sized in world units with a cap, and the POI's own colour for a symbol that replaces a point's dot. Every member must see the same symbol, so it is a prop, and the POI prop set is part of the wire format (`add` and `update` ops, snapshots, events, delete effects) and of the storage format (the stored props JSON of each POI), so extending it is a format change.

## Decision

A POI MAY carry `icon`, one value of the closed enum `circle` | `square` | `triangle` | `diamond` | `star` | `cross`, whatever its `shape` ([OBJ-15], [OBJ-15c]).

- The prop is optional, like `label_at`: missing means no icon, and absence is the only way to say so. There is no `none` value on the wire or in storage; the board's `none` choice removes the key ([UI-92b]). The server holds it as an optional enum, since Odin's JSON `omitempty` never omits an enum's zero value. A POI without an icon keeps exactly the prop set it had before this change.
- Validation is strict, under the existing [OPS-10o]: an unknown name, `"none"`, `null` or a value that is not a string is refused with `invalid_payload`, and so is `icon` on any other kind, as an unknown field. Validation lives in `web/`; the core needs none, since the enum admits only valid values.
- Stored POIs are not migrated and the model version does not change. The store decodes `icon` leniently: a stored POI without it loads without an icon, and a name this build does not know is left out, so one unknown value cannot fail the whole chamber's load.
- The symbol's outline, size, halo and centre are geometry derived in the client ([ARCH-10]); the server stores and validates the name, never geometry. The spec fixes only the structure ([UI-31f] to [UI-31k], [UI-31d]); sizes, the halo and the symbols' optical balance are look, kept as client constants and reviewed through screenshots (visual design decision 50).
- The board offers the icon in a picker on one selected POI and in the POI tool's options ([UI-92], [UI-33b]); changing a POI's shape keeps its icon ([UI-2e]).

## Alternatives

- **A required prop with a `none` value.** Every POI would grow `"icon": "none"`, a POI added by a tab loaded before the deploy, or pasted from an older copy, would be refused, and the server's enum would need a zero value meaning absence. Rejected.
- **Accepting `"none"` as a synonym for absence.** Lenient, but the wire would have two spellings of one state, and an op would mean something other than what it says. Rejected for strict validation, like every other prop.
- **Icons on rooms and other kinds.** Rooms already carry a centred label in the icon's place. Left for a later change; adding a kind is another format change.
- **A semantic set (door, stairs, trap, chest).** More specific, but a closed list of meanings never fits every table's game. Geometric symbols stay neutral, and members give them meaning, as a map key does. Rejected by the user.
- **A Unicode symbol typed into the label.** Possible today, but drawn below the box at label size, dependent on the font holding the glyph, and unable to mark a point. Rejected.
- **A cap in screen pixels.** Zoomed out, a capped icon would grow relative to its box and to room labels, the heavy look the prototype showed. Rejected by the user for a cap in world units.

## Consequences

Members can tell POI kinds apart at a glance on every board, and a new symbol is one enum value away, which older builds load as no icon. The store must keep decoding POI props leniently. A tab loaded before the deploy that edits an iconed POI's props replaces them wholesale ([OPS-3b]) and silently drops its icon, which other members see; a reload fixes the tab. Two members editing one POI resolve last-write-wins on the whole prop set ([OPS-9b]), so picking an icon can undo another member's colour change, as ADR 0049 and ADR 0057 already accept. A point POI's outline for clicks, line ends and clipping becomes the circle around its icon, so a line into a star or a cross can stop a few pixels short of the shape between its tips. On a concave polygon the icon may spill over a notch, and that spilled part is not a click target ([UI-7c]).
