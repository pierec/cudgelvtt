# 0050. Lines are children of rooms

- **Status:** Accepted
- **Date:** 2026-11-20

## Context

Deleting a room deletes its children in the same op ([ROOM-6c], ADR 0047), and moving, copying or duplicating a room carries them ([ROOM-5], [UI-34i], [UI-48]). Lines were always world-parented ([LINE-1], [OPS-10w]), so a line drawn between objects in a room stayed behind when the room was deleted, its ends freed onto the spot where the room had been ([LINE-4]). Moving the room likewise left a line's Free ends and bends behind ([LINE-6]). POIs, notes and images do not behave that way, and members saw lines as inconsistent.

The server holds no outline geometry and no line paths ([ARCH-10]), so whichever rule decides that a line belongs to a room has to run in the client, as parenting does for every other object ([ROOM-3]).

## Decision

A line may name a room as its `parent`, like any other non-room object; `line_cannot_have_parent` goes. A line is inside a room when both its ends, at their resolved positions, lie within the room's outline, a Free end at the line's anchor plus its offset and an Attached end at its object's center; bends play no part ([ROOM-2b]). The client parents a line per [ROOM-3] when it is drawn, dropped, pasted or duplicated, and when one of its ends is released ([LINE-7]). Bend edits never reparent ([LINE-7b]), since they cannot change the outcome.

A child line's anchor is relative to its room ([OBJ-2b]); its Free ends and bends stay relative to that anchor, so they follow the room. The server checks only that the parent is a live room ([OPS-10a]); when a delete frees a child line's end, the server adds the room's anchor to compute it against the line's anchor ([LINE-4]). A delete that removes a line converts none of its ends ([LINE-4e]).

The `deleted` array keeps ADR 0047's meaning: the ids of the children a room delete removed, which now may include lines. Undo re-adds the room, then its other children, then its lines, so every attached end names a live object ([UNDO-7d]).

Lines stored before this change are not migrated: no row is rewritten and `user_version` is unchanged. They stay world-parented until a member moves, end-drags, pastes or duplicates them.

## Alternatives

- **Delete lines whose every end is attached to an object the delete removes.** Decided on the server with no geometry and covers old chambers, but lines would still not move, copy or duplicate with their room, so deletion and everything else would disagree.
- **Test the whole drawn curve for containment.** Closest to the literal meaning, but the curve is clipped at attached outlines and sampled, so borderline cases are hard to predict and explain.
- **Test a single center point, as [ROOM-2] does.** One rule for every kind, but a connector between two adjoining rooms could land in one of them and vanish with it.
- **Broaden `deleted` to name non-children too.** Not needed once lines are children.

## Consequences

Deleting, moving, copying and duplicating a room treat the lines inside it as they treat its POIs, notes and images, with no new wire field. A line's parent can go stale: moving an attached object sends no line op ([LINE-3b]), and a group move gives a fully attached line without bends no patch ([UI-37e]), so neither reparents it, as resizing a room strands children ([ROOM-7]). A curve whose ends are inside but whose bends swing outside still goes with the room.

Reversing this is costly: stored lines would carry room parents and relative anchors that a later change would have to rewrite. Revisit if members expect lines to be adopted by a room drawn over them, or a stroke drawn wholly inside an empty room to add a line ([UI-16e]).
