import { describe, expect, it } from "vitest";

import { changesOf, createHighlights, fadeAlpha, GHOST_FADES, HALO_FADES } from "../src/render/highlight";
import { layout } from "../src/render/layout";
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

    expect(highlights.live(0).halos).toEqual([
      { id: "theirs", alpha: HALO_FADES.full.peak },
      { id: "mine", alpha: HALO_FADES.own.peak },
    ]);
    expect(highlights.live(HALO_FADES.own.duration).halos.map((halo) => halo.id)).toEqual(["theirs"]);
  });

  it("restarts the halo of an object changed again", () => {
    const highlights = createHighlights();
    highlights.mark("r", "full", 0);
    highlights.mark("r", "full", 1000);

    expect(highlights.live(1000).halos).toEqual([{ id: "r", alpha: HALO_FADES.full.peak }]);
  });

  it("drops what has faded", () => {
    const highlights = createHighlights();
    highlights.mark("r", "full", 0);
    highlights.live(HALO_FADES.full.duration);

    expect(highlights.live(0).halos).toEqual([]);
  });

  it("keeps a deleted object's ghost and drops its halo", () => {
    const highlights = createHighlights();
    const [item] = layout(objectsOf(room("r", 0, 0, 10, 10)), measure);
    highlights.mark("r", "full", 0);
    highlights.ghost(item!, "full", 0);

    const live = highlights.live(0);
    expect(live.halos).toEqual([]);
    expect(live.ghosts).toEqual([{ item, alpha: GHOST_FADES.full.peak }]);
    expect(highlights.live(GHOST_FADES.full.duration).ghosts).toEqual([]);
  });

  it("forgets everything on reset", () => {
    const highlights = createHighlights();
    const [item] = layout(objectsOf(room("r", 0, 0, 10, 10)), measure);
    highlights.mark("p", "full", 0);
    highlights.ghost(item!, "full", 0);
    highlights.reset();

    expect(highlights.live(0)).toEqual({ halos: [], ghosts: [] });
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
    const event = opEvent(1, { op_id: "o", type: "update", id: "p", patch: { x: 5 } });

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

  it("names nothing for a meta change", () => {
    const after = objectsOf(poi("p", 0, 0));
    const event = opEvent(1, { op_id: "o", type: "meta", patch: { name: "Crypt" } });

    expect(changesOf(event, ["p"], after)).toEqual({ changed: [], removed: [] });
  });
});
