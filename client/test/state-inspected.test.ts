import { beforeEach, describe, expect, it } from "vitest";

import { HEX_RATIO } from "../src/domain/hex";
import { newHex } from "../src/domain/model";
import type { BoardObject, ObjectOpDraft, ObjectPatch } from "../src/domain/wire";
import { inspectedObject, inspectedTool } from "../src/state/inspected";
import type { Inspected } from "../src/state/inspected";
import type { Style } from "../src/domain/model";
import { NO_SCALES, PLAIN_SQUARES, squareReading } from "../src/domain/scale";
import type { Reading } from "../src/domain/scale";
import { frame, line, poi, room } from "./domain-fixtures";

describe("an inspected object", () => {
  let patches: ObjectPatch[];

  beforeEach(() => {
    patches = [];
  });

  const inspecting = (object: BoardObject, reading: Reading = PLAIN_SQUARES): Inspected =>
    inspectedObject({ patch: (_, patch) => patches.push(patch) }, object, reading);

  it("patches a prop that changes and leaves one that does not", () => {
    const inspected = inspecting(room("r", 0, 0, 40, 40));

    inspected.set("label", "");
    inspected.set("color", String(inspected.fields.color).toLowerCase());
    inspected.set("shape", inspected.fields.shape);

    expect(patches).toEqual([]);

    inspected.set("label", "crypt");

    expect(patches).toMatchObject([{ props: { label: "crypt" } }]);
  });

  it("leaves the icon of a POI without one at none", () => {
    const inspected = inspecting(poi("p", 0, 0));

    inspected.set("icon", "none");

    expect(patches).toEqual([]);

    inspected.set("icon", "star");

    expect(patches).toMatchObject([{ props: { icon: "star" } }]);
  });

  it("compares a line's decorations as the ordered list it keeps", () => {
    const inspected = inspecting(line("l", 0, 0, [{ dx: 0, dy: 0 }, { dx: 40, dy: 0 }]));

    inspected.set("decorations", []);

    expect(patches).toEqual([]);

    inspected.set("decorations", ["crossed"]);

    expect(patches).toMatchObject([{ props: { decorations: ["crossed"] } }]);
  });

  it("resizes to a positive size that differs, typed in squares", () => {
    const inspected = inspecting(room("r", 0, 0, 40, 40));

    expect(inspected.resize("w", 0)).toBe(false);
    expect(inspected.resize("w", Number.NaN)).toBe(false);
    expect(inspected.resize("w", 4)).toBe(true);
    expect(patches).toEqual([]);

    expect(inspected.resize("w", 8)).toBe(true);
    expect(patches).toEqual([{ w: 80 }]);
  });

  it("shows its size in the reading's scale and unit", () => {
    const inspected = inspecting(room("r", 0, 0, 50, 40), squareReading({ amount: 1.5, unit: "m" }));

    expect(inspected.size).toEqual({ w: "7.5", h: "6", size: "" });
    expect(inspected.unit).toBe("m");
  });

  it("holds a frame's own scales, and none for any other kind", () => {
    expect(inspecting(frame("f", 0, 0, 100, 100, {}, { square_scale: { amount: 1.5, unit: "m" } })).scales).toEqual({ square_scale: { amount: 1.5, unit: "m" }, hex_scale: null });
    expect(inspecting(room("r", 0, 0, 40, 40)).scales).toBeNull();
  });

  it("patches a frame's scales only when they change", () => {
    const metres = { amount: 1.5, unit: "m" };
    const miles = { amount: 6, unit: "mi" };
    const inspected = inspecting(frame("f", 0, 0, 100, 100, {}, { square_scale: metres, hex_scale: miles }));

    inspected.set("scales", { square_scale: { ...metres } });
    expect(patches).toEqual([]);

    inspected.set("scales", { square_scale: null });
    inspected.set("scales", NO_SCALES);

    expect(patches).toEqual([
      { props: { weight: "fine", dash: "dashed", color: "#4a4036", label: "", hex_scale: miles } },
      { props: { weight: "fine", dash: "dashed", color: "#4a4036", label: "" } },
    ]);
  });

  it("leaves a frame that sets no scale alone when told to follow the chamber", () => {
    inspecting(frame("f", 0, 0, 100, 100)).set("scales", NO_SCALES);

    expect(patches).toEqual([]);
  });

  it("resizes a hex by its one tip-to-tip size, keeping its box's corner", () => {
    const inspected = inspecting({ ...newHex("h", { x: 120, y: 117 }, { orientation: "pointy" }), z: 1 });

    expect(inspected.size).toEqual({ w: "", h: "", size: "4" });
    expect(inspected.resize("size", 0)).toBe(false);
    expect(inspected.resize("size", 4)).toBe(true);
    expect(patches).toEqual([]);

    expect(inspected.resize("size", 4.567)).toBe(true);
    expect(patches).toEqual([{ w: 45.67 * HEX_RATIO, h: 45.67 }]);
  });

  it("gives no other object a tip-to-tip size", () => {
    expect(inspecting(room("r", 0, 0, 40, 40)).resize("size", 8)).toBe(false);
    expect(patches).toEqual([]);
  });

  it("leaves a size typed back as it shows, rounded", () => {
    const inspected = inspecting(room("r", 0, 0, 43.74, 30), squareReading({ amount: 5, unit: "ft" }));

    expect(inspected.size.w).toBe("21.9");
    expect(inspected.resize("w", 21.9)).toBe(true);
    expect(patches).toEqual([]);
  });
});

describe("an inspected tool", () => {
  let style: Style;

  beforeEach(() => {
    style = {};
  });

  const interaction = {
    toolStyle: (): Style => style,
    setToolStyle: (_: unknown, change: Style): void => {
      style = { ...style, ...change };
    },
  };

  it("shows the tool's defaults under what was set", () => {
    inspectedTool(interaction, "room", NO_SCALES).set("shape", "ellipse");

    const inspected = inspectedTool(interaction, "room", NO_SCALES);

    expect(inspected.fields.shape).toBe("ellipse");
    expect(inspected.size).toEqual({ w: "4", h: "3", size: "" });
    expect(inspected.unit).toBe("sq");
  });

  it("takes a positive box size only", () => {
    const inspected = inspectedTool(interaction, "poi", NO_SCALES);

    expect(inspected.resize("w", -1)).toBe(false);
    expect(inspected.resize("h", 0.7)).toBe(true);
    expect(style).toEqual({ h: 7 });
  });

  it("reads a room or POI tool's size in the chamber's square scale", () => {
    const inspected = inspectedTool(interaction, "room", { square_scale: { amount: 3, unit: "ft" }, hex_scale: null });

    expect(inspected.size).toMatchObject({ w: "12", h: "9" });
    expect(inspected.unit).toBe("ft");
    expect(inspected.resize("w", 10)).toBe(true);
    expect(style).toEqual({ w: 33.33 });
  });

  it("takes a hex size the board can draw, in plain squares whatever the square scale", () => {
    const inspected = inspectedTool(interaction, "hex", { square_scale: { amount: 5, unit: "ft" }, hex_scale: null });

    expect(inspected.size.size).toBe("4");
    expect(inspected.unit).toBe("sq");
    expect(inspected.hexStep).toBeNull();
    expect(inspected.resize("size", 0)).toBe(false);
    expect(inspected.resize("size", 6)).toBe(true);
    expect(style).toEqual({ size: 60 });
  });

  it("names the chamber's hex scale under the hex tool's size", () => {
    const inspected = inspectedTool(interaction, "hex", { square_scale: null, hex_scale: { amount: 6, unit: "mi" } });

    expect(inspected.hexStep).toEqual({ cell: "hex", text: "6 mi" });
  });
});
