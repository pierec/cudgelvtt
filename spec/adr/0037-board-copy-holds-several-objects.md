# 0037. Board copy holds several objects

- **Status:** Proposed
- **Date:** 2026-11-15

## Context

ADR 0036 put a copied object on the system clipboard as `{v: 1, chamber, clipping: {object, center, children}}`: one object, with a room's children beside it. Multi-selection ([UI-34], spec v0.37) copies every selected object, and a line attached to another copied object must paste attached to that object's copy ([UI-34o]). The single-object payload can express neither.

## Decision

- Copying writes `{v: 2, chamber, clipping: {objects, center}}` under `application/x-cudgelvtt+json`.
- `objects` lists the copied objects in the order to add them. A top-level object is world-parented at its world anchor. A room's children follow it, with `parent` naming the room's id in the copy. A line end attached to an object in the copy keeps that id; any other attached end is Free at its object's world center at copy time ([UI-34j]). Lines come after every object they attach to. A selected child whose room is also selected appears once, as the room's child ([UI-34p]).
- `objects` keeps the selection's order, except that lines come after every other object; the first entry is the "first object copied" that a paste of several objects lands as the dragged one ([UI-34e]).
- `center` is the center of the box bounding the copied objects, a room's children included, a line bounded by its ends ([UI-34d]).
- On paste, every id in the copy is replaced by a new one, and `parent` and attached ends are rewritten to the new ids, so the adds form one valid `batch` ([OPS-12b]). The batch adds rooms first, since a pasted object may land in a pasted room, and lines last, after the objects they attach to; otherwise it keeps the copy's order, so a room's children keep their stacking ([OBJ-4]).
- Paste still reads `v: 1` and treats it as a copy of one object with its children, so a copy made before the upgrade still pastes.
- Clipboard text stays untrusted. Its structure is checked before pasting, including that every `parent` and attached end names an earlier object in the copy, and the server validates the resulting ops.

## Alternatives

- **Several `v: 1` clippings in an array.** Ids are not shared between clippings, so lines could not stay attached to copied objects.
- **Keep ids on paste and rely on [OPS-2b].** Pasting twice, or pasting into the chamber the objects came from, would collide with live ids ([OPS-2]).

## Consequences

- The clipboard holds whole areas of a map, joined lines included.
- The reader keeps a small `v: 1` branch. It can be dropped once no copy from before v0.37 could still sit on a clipboard.
