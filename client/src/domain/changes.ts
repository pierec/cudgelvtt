// What an op event did to the board: the objects it changed or removed, and how far it moved one.

import { appliedOps } from "./batch";
import { type Objects, worldAnchor } from "./geometry";
import type { ObjectPatch, OpEvent, Point } from "./wire";

export interface Changes {
  changed: string[];
  removed: string[];
}

// The objects an op event left changed, every op of a batch or a revert counted, and those it removed, given the ids
// before it and the objects after.
export function changesOf(event: OpEvent, before: Iterable<string>, after: Objects): Changes {
  const touched = appliedOps(event).flatMap(({ op, effects }) => {
    const target = op.type === "add" ? [op.object.id] : op.type === "update" ? [op.id] : [];

    return [...target, ...effects.map((effect) => effect.id)];
  });

  return {
    changed: [...new Set(touched)].filter((id) => after.has(id)),
    removed: [...before].filter((id) => !after.has(id)),
  };
}

// From where an object now is back to where it was in the world, when a patch only moved it; undefined otherwise.
// The anchor before the op is resolved against the objects before it, the anchor after against the objects after.
export function moveOffset(id: string, patch: ObjectPatch, before: Objects, after: Objects): Point | undefined {
  const previous = before.get(id);
  const current = after.get(id);
  const moves = patch.x !== undefined || patch.y !== undefined || patch.parent !== undefined;

  if (!previous || !current || !moves || patch.w !== undefined || patch.h !== undefined) {
    return undefined;
  }

  const from = worldAnchor(previous, before);
  const to = worldAnchor(current, after);
  const offset = { x: from.x - to.x, y: from.y - to.y };

  return offset.x === 0 && offset.y === 0 ? undefined : offset;
}
