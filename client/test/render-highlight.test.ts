import { describe, expect, it } from "vitest";

import { APPEAR_DURATION, appearAlpha, changesOf, createHighlights, fadeAlpha, GHOST_FADES, HALO_FADES, isIdle, moveOffset, SLIDE_DURATION, slideRemaining } from "../src/render/highlight";
import { layout } from "../src/render/layout";
import type { BoardObject, ObjectPatch } from "../src/domain/wire";
import { objectsOf, opEvent, poi, room } from "./domain-fixtures";

const measure = (text: string, size: number): number => text.length * size * 0.5;

describe("fade", () => {
  const fade = { duration: 1000, peak: 0.8 };

  it("starts at its peak", () => {
    expect(fadeAlpha(fade, 0)).toBeCloseTo(0.8);
  });

  it("eases out, losing most of its strength early", () => {
    expect(fadeAlpha(fade, 500)).toBeCloseTo(0.2);
  });

  it("ends after its duration", () => {
    expect(fadeAlpha(fade, 999)).toBeGreaterThan(0);
    expect(fadeAlpha(fade, 1000)).toBeUndefined();
  });
});

describe("highlights", () => {
  it("gives a member's own change a fainter, briefer halo than another member's", () => {
    const highlights = createHighlights();
    highlights.mark("theirs", "full", 0);
    highlights.mark("mine", "own", 0);

    expect(highlights.live(0).halos).toEqual(new Map([["theirs", HALO_FADES.full.peak], ["mine", HALO_FADES.own.peak]]));
    expect([...highlights.live(HALO_FADES.own.duration).halos.keys()]).toEqual(["theirs"]);
  });

  it("restarts the halo of an object changed again", () => {
    const highlights = createHighlights();
    highlights.mark("r", "full", 0);
    highlights.mark("r", "full", 1000);

    expect(highlights.live(1000).halos).toEqual(new Map([["r", HALO_FADES.full.peak]]));
  });

  it("drops what has faded", () => {
    const highlights = createHighlights();
    highlights.mark("r", "full", 0);
    highlights.live(HALO_FADES.full.duration);

    expect(isIdle(highlights.live(0))).toBe(true);
  });

  it("keeps a deleted object's ghost and drops its halo", () => {
    const highlights = createHighlights();
    const [item] = layout(objectsOf(room("r", 0, 0, 10, 10)), measure);
    highlights.mark("r", "full", 0);
    highlights.ghost(item!, "full", 0);

    const live = highlights.live(0);
    expect(live.halos.size).toBe(0);
    expect(live.ghosts).toEqual([{ item, alpha: GHOST_FADES.full.peak }]);
    expect(highlights.live(GHOST_FADES.full.duration).ghosts).toEqual([]);
  });

  it("forgets everything on reset", () => {
    const highlights = createHighlights();
    const [item] = layout(objectsOf(room("r", 0, 0, 10, 10)), measure);
    highlights.mark("p", "full", 0);
    highlights.appear("q", 0);
    highlights.slide("s", { x: 10, y: 0 }, 0);
    highlights.ghost(item!, "full", 0);
    highlights.reset();

    expect(isIdle(highlights.live(0))).toBe(true);
  });
});

describe("appearing and sliding", () => {
  it("fades a new object in from nothing", () => {
    expect(appearAlpha(0)).toBe(0);
    expect(appearAlpha(APPEAR_DURATION / 2)).toBeCloseTo(0.75);
    expect(appearAlpha(APPEAR_DURATION)).toBeUndefined();
  });

  it("slides a moved object in from the whole offset, decelerating", () => {
    expect(slideRemaining(0)).toBe(1);
    expect(slideRemaining(SLIDE_DURATION / 2)).toBeCloseTo(0.125);
    expect(slideRemaining(SLIDE_DURATION)).toBeUndefined();
  });

  it("draws a sliding object the remaining share of its offset away", () => {
    const highlights = createHighlights();
    highlights.slide("p", { x: -40, y: 80 }, 0);

    expect(highlights.live(0).offsets.get("p")).toEqual({ x: -40, y: 80 });
    expect(highlights.live(SLIDE_DURATION).offsets.size).toBe(0);
  });

  it("gives a new object its opacity until it has faded in", () => {
    const highlights = createHighlights();
    highlights.appear("p", 0);

    expect(highlights.live(0).opacity.get("p")).toBe(0);
    expect(highlights.live(APPEAR_DURATION).opacity.size).toBe(0);
  });
});

describe("move offset", () => {
  // The object as the patch leaves it, against the objects after the op.
  const slide = (before: BoardObject[], patch: ObjectPatch, id = "p", after = before.map((o) => (o.id === id ? ({ ...o, ...patch } as BoardObject) : o))) =>
    moveOffset(id, patch, objectsOf(...before), objectsOf(...after));

  it("points from where a moved object is back to where it was", () => {
    expect(slide([poi("p", 10, 20)], { x: 50, y: 0 })).toEqual({ x: -40, y: 20 });
  });

  it("keeps the axis a patch leaves alone", () => {
    expect(slide([poi("p", 10, 20)], { x: 30 })).toEqual({ x: -20, y: 0 });
  });

  it("is undefined for a resize, which also moves the corner", () => {
    expect(slide([poi("p", 10, 20)], { x: 0, w: 40 })).toBeUndefined();
  });

  it("is undefined for a change that does not move", () => {
    expect(slide([poi("p", 10, 20)], { z: 3 })).toBeUndefined();
    expect(slide([poi("p", 10, 20)], { x: 10, y: 20 })).toBeUndefined();
    expect(moveOffset("p", { x: 10 }, objectsOf(), objectsOf())).toBeUndefined();
  });

  it("starts from the room's anchor when an object leaves it for the world", () => {
    const r = room("r", 100, 200, 300, 300);

    expect(slide([r, poi("p", 10, 20, { parent: "r" })], { parent: "", x: 300, y: 400 })).toEqual({ x: -190, y: -180 });
  });

  it("ends at the room's anchor when an object enters it from the world", () => {
    const r = room("r", 100, 200, 300, 300);

    expect(slide([r, poi("p", 300, 400)], { parent: "r", x: 10, y: 20 })).toEqual({ x: 190, y: 180 });
  });

  it("goes between the anchors of two rooms", () => {
    const a = room("a", 100, 0, 300, 300);
    const b = room("b", 0, 500, 300, 300);

    expect(slide([a, b, poi("p", 10, 20, { parent: "a" })], { parent: "b", x: 5, y: 5 })).toEqual({ x: 105, y: -485 });
  });

  it("is undefined when a new parent keeps the world position", () => {
    const r = room("r", 100, 200, 300, 300);

    expect(slide([r, poi("p", 110, 220)], { parent: "r", x: 10, y: 20 })).toBeUndefined();
    expect(slide([r, poi("p", 10, 20, { parent: "r" })], { parent: "", x: 110, y: 220 })).toBeUndefined();
  });

  it("resolves the new anchor against the objects after the op", () => {
    const before = [room("r", 0, 0, 300, 300), poi("p", 10, 10, { parent: "r" })];
    const after = [room("r", 50, 0, 300, 300), poi("p", 20, 10, { parent: "r" })];

    expect(moveOffset("p", { x: 20 }, objectsOf(...before), objectsOf(...after))).toEqual({ x: -60, y: 0 });
  });
});

describe("changes of an op event", () => {
  it("names an added object as changed", () => {
    const after = objectsOf(poi("p", 0, 0));
    const event = opEvent(1, { op_id: "o", type: "add", object: poi("p", 0, 0) });

    expect(changesOf(event, [], after)).toEqual({ changed: ["p"], removed: [] });
  });

  it("names an updated object as changed", () => {
    const after = objectsOf(poi("p", 5, 0));
    const event = opEvent(1, { op_id: "o", type: "update", id: "p", kind: "poi", patch: { x: 5 } });

    expect(changesOf(event, ["p"], after)).toEqual({ changed: ["p"], removed: [] });
  });

  it("names a deleted object as removed and the objects its effects patched as changed", () => {
    const after = objectsOf(poi("q", 0, 0));
    const event = opEvent(1, { op_id: "o", type: "delete", id: "r" }, [{ id: "q", patch: { x: 0 } }]);

    expect(changesOf(event, ["r", "q"], after)).toEqual({ changed: ["q"], removed: ["r"] });
  });

  it("names every object as removed by a clear", () => {
    const event = opEvent(1, { op_id: "o", type: "clear" });

    expect(changesOf(event, ["r", "q"], objectsOf())).toEqual({ changed: [], removed: ["r", "q"] });
  });

  it("names what every op of a batch changed and removed", () => {
    const after = objectsOf(poi("p", 5, 0), poi("q", 0, 0), poi("n", 0, 0));
    const event = opEvent(1, {
      op_id: "o",
      type: "batch",
      ops: [
        { type: "update", id: "p", kind: "poi", patch: { x: 5 } },
        { type: "delete", id: "r", effects: [{ id: "q", patch: { x: 0 } }] },
        { type: "add", object: poi("n", 0, 0) },
      ],
    });

    expect(changesOf(event, ["p", "q", "r"], after)).toEqual({ changed: ["p", "q", "n"], removed: ["r"] });
  });

  it("names nothing for a meta change", () => {
    const after = objectsOf(poi("p", 0, 0));
    const event = opEvent(1, { op_id: "o", type: "meta", patch: { name: "Crypt" } });

    expect(changesOf(event, ["p"], after)).toEqual({ changed: [], removed: [] });
  });
});
