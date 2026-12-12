import { beforeEach, describe, expect, it } from "vitest";

import type { BoardObject, ObjectOpDraft, ObjectPatch } from "../src/domain/wire";
import { inspectedObject, inspectedTool } from "../src/state/inspected";
import type { Inspected } from "../src/state/inspected";
import type { Style } from "../src/domain/model";
import { line, poi, room } from "./domain-fixtures";

describe("an inspected object", () => {
  let patches: ObjectPatch[];

  beforeEach(() => {
    patches = [];
  });

  const inspecting = (object: BoardObject): Inspected => inspectedObject({ patch: (_, patch) => patches.push(patch) }, object);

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

  it("resizes to a positive size that differs", () => {
    const inspected = inspecting(room("r", 0, 0, 40, 40));

    expect(inspected.resize("w", 0)).toBe(false);
    expect(inspected.resize("w", Number.NaN)).toBe(false);
    expect(inspected.resize("w", 40)).toBe(true);
    expect(patches).toEqual([]);

    expect(inspected.resize("w", 80)).toBe(true);
    expect(patches).toEqual([{ w: 80 }]);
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
    inspectedTool(interaction, "room").set("shape", "ellipse");

    const inspected = inspectedTool(interaction, "room");

    expect(inspected.fields.shape).toBe("ellipse");
    expect(inspected.size).toEqual({ w: 40, h: 30 });
  });

  it("takes a positive box size only", () => {
    const inspected = inspectedTool(interaction, "poi");

    expect(inspected.resize("w", -1)).toBe(false);
    expect(inspected.resize("h", 7)).toBe(true);
    expect(style).toEqual({ h: 7 });
  });

  it("takes a hex size the board can draw", () => {
    const inspected = inspectedTool(interaction, "hex");

    expect(inspected.resize("size", 0)).toBe(false);
    expect(inspected.resize("size", 60)).toBe(true);
    expect(style).toEqual({ size: 60 });
  });
});
