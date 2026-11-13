import { describe, expect, it } from "vitest";

import { reorderedZ } from "../src/state/reorder";

const a = { id: "a", z: 1 };
const b = { id: "b", z: 2 };
const c = { id: "c", z: 3 };
const d = { id: "d", z: 4 };

describe("reorderedZ", () => {
  it("brings the selection above everything, keeping its own order", () => {
    expect(reorderedZ([b, a], [a, b, c, d], true)).toEqual([
      { id: "a", z: 5 },
      { id: "b", z: 6 },
    ]);
  });

  it("sends the selection below everything, keeping its own order", () => {
    expect(reorderedZ([d, c], [a, b, c, d], false)).toEqual([
      { id: "c", z: -1 },
      { id: "d", z: 0 },
    ]);
  });

  it("leaves a selection already clear of the rest alone", () => {
    expect(reorderedZ([c, d], [a, b, c, d], true)).toEqual([]);
    expect(reorderedZ([a], [a, b, c, d], false)).toEqual([]);
    expect(reorderedZ([], [a, b], true)).toEqual([]);
  });
});
