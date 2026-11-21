# 0051. Fix the grid square at 10 world units

- **Status:** Accepted
- **Date:** 2026-11-21

## Context

Since v0.3 the grid period is chamber meta: a number in the snapshot's `meta` ([SYNC-2]), a field of the `meta` op patch ([OPS-7]) with its own rejection code `invalid_grid_period`, and a key/value row in the chamber's SQLite `meta` table. A world unit is one CSS pixel at 100% zoom, so the default period of 25 made sizes read as awkward numbers (a POI 12.5 square, a room 100 by 75), and changing the period either relabelled every object or meant nothing at all.

An `/experiment` tried three directions. Display-only feet relabelled every object whenever the grid changed. A rescaled world unit with an editable grid turned the grid setting into a second, shared zoom. A fixed square with no setting, at 4 CSS pixels per unit, read naturally and was approved live; maps are aligned by resizing the image with a size readout instead of by retuning the grid.

Dropping the period changes the wire format, the storage format and the meaning of a world unit, which are hard to reverse.

## Decision

- A square is a fixed 10 world units ([OBJ-3]). The grid has no setting, and visual size is each member's zoom, never a chamber setting.
- At 100% zoom one world unit is 4 CSS pixels, so a square is 40 and every whole-unit coordinate lands on a whole pixel at integer offsets ([UI-1b]). `view.zoom` keeps meaning the zoom percentage.
- `grid_period` leaves the snapshot `meta` and the `meta` op patch. A patch that still names it is an unknown field and is rejected with `invalid_payload` ([OPS-10o]); `invalid_grid_period` is withdrawn ([OPS-10i]).
- Storage stops writing the `grid_period` meta row. A stored row, and stored `meta` ops that carry the field, are ignored on load. There is no migration and no model version bump.
- A note's `size` prop is its font size in CSS pixels at 100% zoom, scaled with the board ([OBJ-9]); new notes use 13.
- A dropped or pasted image starts at its file's pixel size at 100%, that is natural pixels ÷ 4 world units, shrunk to fit 100 units on its longer side ([OBJ-10b]).

No dependency and no package dependency direction changes.

## Alternatives

- **Display-only units (feet) over the editable period.** Relabels every object when the grid changes, and leaves the awkward world numbers underneath. Rejected.
- **A rescaled world unit with an editable grid.** An editable grid is then either a second, shared zoom or meaningless. Rejected.
- **Accept and ignore `grid_period` for one release.** Spares a tab opened before an upgrade one rejected op, but needs an exception to the unknown-field rule and a second change to remove it. Rejected.
- **Note `size` in world units.** Keeps one unit for every length, but makes the default 3.25 and leads browsers to round glyph advances at tiny font sizes. Rejected.
- **Image natural pixels as world units, capped at 100.** What the prototype did; small images arrive 4× upscaled and anything over 100 pixels arrives the same size. Rejected.

## Consequences

Sizes read as whole numbers: a POI 5 × 5, a room 40 × 30, paste and duplicate one square. Existing chambers are dev data and are not migrated: they draw about 4× larger, and their notes keep their stored `size`, so old note text looks small in its now-larger box. A map with a border or partial edge square must be fitted with snapping off; a typed image width is left for later. Store and domain unit tests cover loading a chamber that still holds a `grid_period` row, since a black-box scenario cannot seed old storage. Revisit this record if chambers need different scales, such as hex grids or mixed map scales.
