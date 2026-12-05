// Which animations an op event starts: a pure reading of the board before and after it.

import { appliedOps } from "../../domain/batch";
import { changesOf, moveOffset } from "../../domain/changes";
import type { Objects } from "../../domain/geometry";
import type { OpEvent } from "../../domain/wire";
import type { RenderItem } from "../layout";
import type { Animation } from "./animation";

// An op event as applied: the objects `before` and `after` it, the render list laid out before it, which gives
// ghosts their outline and slides their origin, and whether the op is this seat's own.
export interface OpChange {
  event: OpEvent;
  before: Objects;
  after: Objects;
  renderListBefore: readonly RenderItem[];
  own: boolean;
}

// Every op of a batch or a revert counts. A removed object leaves a ghost. Another member's moved objects leave a ghost and slide
// over from where they were, their new objects fade in, and whatever else they changed gets a halo; this seat's own
// changes only get a faint halo or a faint ghost. The order of the list matters only between animations of the same
// kind on the same object, where the last one wins.
export function animationsOf({ event, before, after, renderListBefore, own }: OpChange): Animation[] {
  const strength = own ? "faint" : "full";
  const applied = appliedOps(event);
  const { changed, removed } = changesOf(event, before.keys(), after);
  const itemOf = (id: string): RenderItem | undefined => renderListBefore.find((item) => item.id === id);

  const gone = new Set(removed);
  const ghosts = renderListBefore.filter((item) => gone.has(item.id)).map((item): Animation => ({ kind: "ghost", item, strength }));

  const moves = own
    ? []
    : applied.flatMap(({ op }): Animation[] => {
        const offset = op.type === "update" ? moveOffset(op.id, op.patch, before, after) : undefined;
        const item = op.type === "update" ? itemOf(op.id) : undefined;

        return offset && item ? [{ kind: "ghost", item, strength }, { kind: "slide", id: item.id, offset }] : [];
      });

  const added = new Set(applied.flatMap(({ op }) => (op.type === "add" ? [op.object.id] : [])));
  const marks = changed.map((id): Animation => (!own && added.has(id) ? { kind: "appear", id } : { kind: "halo", id, strength }));

  return [...ghosts, ...moves, ...marks];
}
