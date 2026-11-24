import { describe, expect, it } from "vitest";

import type { Animation, Strength } from "../src/render/animation/animation";
import { createAnimator } from "../src/render/animation/animator";
import { APPEAR_DURATION, GHOST_FADES, HALO_FADES, SLIDE_DURATION } from "../src/render/animation/curves";
import { STILL } from "../src/render/animation/frame";
import { layout } from "../src/render/layout";
import { objectsOf, room } from "./domain-fixtures";

const textMeasure = (text: string, size: number): number => text.length * size * 0.5;
const [roomItem] = layout(objectsOf(room("r", 0, 0, 10, 10)), textMeasure);
const ghostOf = (strength: Strength = "full"): Animation => ({ kind: "ghost", item: roomItem!, strength });

describe("animator", () => {
  it("gives a member's own change a fainter, briefer halo than another member's", () => {
    const animator = createAnimator();
    animator.start([
      { kind: "halo", id: "theirs", strength: "full" },
      { kind: "halo", id: "mine", strength: "faint" },
    ]);

    expect(animator.tick(0).frame.looks).toEqual(
      new Map([
        ["theirs", { halo: HALO_FADES.full.peak }],
        ["mine", { halo: HALO_FADES.faint.peak }],
      ]),
    );
    expect([...animator.tick(HALO_FADES.faint.duration).frame.looks.keys()]).toEqual(["theirs"]);
  });

  it("starts what it is given at the next tick", () => {
    const animator = createAnimator();
    animator.tick(0);
    animator.start([{ kind: "halo", id: "r", strength: "full" }]);

    expect(animator.tick(5000).frame.looks).toEqual(new Map([["r", { halo: HALO_FADES.full.peak }]]));
  });

  it("restarts the halo of an object changed again", () => {
    const animator = createAnimator();
    animator.start([{ kind: "halo", id: "r", strength: "full" }]);
    animator.tick(0);
    animator.start([{ kind: "halo", id: "r", strength: "full" }]);

    expect(animator.tick(1000).frame.looks).toEqual(new Map([["r", { halo: HALO_FADES.full.peak }]]));
  });

  it("keeps the last of two animations of the same kind on the same object", () => {
    const animator = createAnimator();
    animator.start([
      { kind: "slide", id: "p", offset: { x: 10, y: 0 } },
      { kind: "slide", id: "p", offset: { x: 0, y: 20 } },
    ]);

    expect(animator.tick(0).frame.looks.get("p")).toEqual({ offset: { x: 0, y: 20 } });
  });

  it("keeps a halo until exactly its duration", () => {
    const animator = createAnimator();
    animator.start([{ kind: "halo", id: "r", strength: "full" }]);
    animator.tick(0);

    expect(animator.tick(HALO_FADES.full.duration - 1).frame.looks.get("r")?.halo).toBeGreaterThan(0);
    expect(animator.tick(HALO_FADES.full.duration).frame.looks.size).toBe(0);
  });

  it("runs until what it started has ended", () => {
    const animator = createAnimator();
    animator.start([{ kind: "halo", id: "r", strength: "full" }]);

    expect(animator.tick(0).running).toBe(true);
    expect(animator.tick(HALO_FADES.full.duration)).toEqual({ frame: STILL, running: false });
    expect(animator.tick(HALO_FADES.full.duration + 1)).toEqual({ frame: STILL, running: false });
  });

  it("holds an animation at its start when a tick comes earlier than the one that started it", () => {
    const animator = createAnimator();
    animator.start([{ kind: "slide", id: "p", offset: { x: 10, y: 0 } }]);
    animator.tick(100);

    expect(animator.tick(50).frame.looks.get("p")).toEqual({ offset: { x: 10, y: 0 } });
  });

  it("keeps a deleted object's ghost and drops its halo", () => {
    const animator = createAnimator();
    animator.start([{ kind: "halo", id: "r", strength: "full" }]);
    animator.start([ghostOf()]);

    const { frame } = animator.tick(0);
    expect(frame.looks.size).toBe(0);
    expect(frame.ghosts).toEqual([{ item: roomItem, alpha: GHOST_FADES.full.peak }]);
    expect(animator.tick(GHOST_FADES.full.duration).frame.ghosts).toEqual([]);
  });

  it("ends an object's fade-in when it leaves a ghost", () => {
    const animator = createAnimator();
    animator.start([{ kind: "appear", id: "r" }]);
    animator.tick(0);
    animator.start([ghostOf()]);

    expect(animator.tick(100).frame.looks.size).toBe(0);
  });

  it("starts what comes with a ghost of the same object whatever the order", () => {
    const animator = createAnimator();
    animator.start([{ kind: "halo", id: "r", strength: "full" }, { kind: "slide", id: "r", offset: { x: 4, y: 0 } }, ghostOf()]);

    const { frame } = animator.tick(0);
    expect(frame.looks.get("r")).toEqual({ halo: HALO_FADES.full.peak, offset: { x: 4, y: 0 } });
    expect(frame.ghosts).toHaveLength(1);
  });

  it("shows every ghost of one object, oldest first", () => {
    const animator = createAnimator();
    animator.start([ghostOf("full")]);
    animator.start([ghostOf("faint")]);

    expect(animator.tick(0).frame.ghosts.map((ghost) => ghost.alpha)).toEqual([GHOST_FADES.full.peak, GHOST_FADES.faint.peak]);
  });

  it("forgets everything on clear", () => {
    const animator = createAnimator();
    animator.start([{ kind: "halo", id: "p", strength: "full" }, { kind: "appear", id: "q" }, { kind: "slide", id: "s", offset: { x: 10, y: 0 } }, ghostOf()]);
    animator.tick(0);
    animator.clear();

    expect(animator.tick(0)).toEqual({ frame: STILL, running: false });
  });

  it("draws a sliding object the remaining share of its offset away", () => {
    const animator = createAnimator();
    animator.start([{ kind: "slide", id: "p", offset: { x: -40, y: 80 } }]);

    expect(animator.tick(0).frame.looks.get("p")?.offset).toEqual({ x: -40, y: 80 });
    expect(animator.tick(SLIDE_DURATION / 2).frame.looks.get("p")?.offset).toEqual({ x: -40 * 0.125, y: 80 * 0.125 });
    expect(animator.tick(SLIDE_DURATION).frame.looks.size).toBe(0);
  });

  it("gives a new object its opacity until it has faded in", () => {
    const animator = createAnimator();
    animator.start([{ kind: "appear", id: "p" }]);

    expect(animator.tick(0).frame.looks.get("p")?.opacity).toBe(0);
    expect(animator.tick(APPEAR_DURATION).frame.looks.size).toBe(0);
  });

  it("tells its listeners when animations start", () => {
    const animator = createAnimator();
    let woken = 0;
    const unsubscribe = animator.onStart(() => woken++);

    animator.start([]);
    animator.start([{ kind: "appear", id: "p" }]);
    unsubscribe();
    animator.start([{ kind: "appear", id: "q" }]);

    expect(woken).toBe(1);
  });
});
