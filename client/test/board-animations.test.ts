import { beforeEach, describe, expect, it } from "vitest";

import { animateShownOps } from "../src/board/animations";
import type { PageVisibility } from "../src/board/animations";
import type { Objects } from "../src/domain/geometry";
import type { BoardObject, OpEvent } from "../src/domain/wire";
import { createAnimator } from "../src/render/animation/animator";
import type { Animator } from "../src/render/animation/animator";
import { GHOST_FADES } from "../src/render/animation/curves";
import { STILL } from "../src/render/animation/frame";
import { layout } from "../src/render/layout";
import type { OpShown } from "../src/state/board.svelte";
import { createEmitter } from "../src/state/emitter";
import type { Emitter } from "../src/state/emitter";
import { opEvent, room } from "./domain-fixtures";

const textMeasure = (text: string, size: number): number => text.length * size * 0.5;

function objectsOf(...objects: BoardObject[]): Objects {
  return new Map(objects.map((object) => [object.id, object]));
}

function shownOp(event: OpEvent, before: Objects, after: Objects, own = false): OpShown {
  return { event, before, after, renderListBefore: layout(before, textMeasure), own };
}

const DELETED = shownOp(opEvent(2, { op_id: "o", type: "delete", id: "r" }), objectsOf(room("r", 0, 0, 40, 40)), objectsOf());

describe("the canvas's animations", () => {
  let opShown: Emitter<OpShown>;
  let reset: Emitter<void>;
  let animator: Animator;
  let hidden: boolean;
  let hide: () => void;
  let stop: () => void;

  beforeEach(() => {
    opShown = createEmitter<OpShown>();
    reset = createEmitter<void>();
    animator = createAnimator();
    hidden = false;

    const hides = createEmitter<void>();
    const visibility: PageVisibility = {
      get hidden() {
        return hidden;
      },
      onHide: (listener) => hides.on(listener),
      onShow: () => () => {},
    };

    hide = () => {
      hidden = true;
      hides.emit();
    };
    stop = animateShownOps({ opShown, reset }, animator, visibility);
  });

  it("leaves the ghost of another member's move where the object was laid out before the op", () => {
    const before = objectsOf(room("r", 0, 0, 40, 40));
    const moved = shownOp(opEvent(2, { op_id: "o", type: "update", id: "r", kind: "room", patch: { x: 100 } }), before, objectsOf(room("r", 100, 0, 40, 40)));

    opShown.emit(moved);

    expect(animator.tick(0).frame.ghosts).toEqual([{ item: moved.renderListBefore[0], alpha: GHOST_FADES.full.peak }]);
  });

  it("forgets running animations on a reset", () => {
    opShown.emit(DELETED);
    expect(animator.tick(0).running).toBe(true);

    reset.emit();

    expect(animator.tick(0)).toEqual({ frame: STILL, running: false });
  });

  it("starts no animation for an op shown while the page is hidden", () => {
    hide();

    opShown.emit(DELETED);

    expect(animator.tick(0)).toEqual({ frame: STILL, running: false });
  });

  it("forgets running animations when the page is hidden", () => {
    opShown.emit(DELETED);
    expect(animator.tick(0).running).toBe(true);

    hide();

    expect(animator.tick(0)).toEqual({ frame: STILL, running: false });
  });

  it("starts nothing once stopped", () => {
    stop();

    opShown.emit(DELETED);

    expect(animator.tick(0)).toEqual({ frame: STILL, running: false });
  });
});
