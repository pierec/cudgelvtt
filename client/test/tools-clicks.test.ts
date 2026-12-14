import { describe, expect, it } from "vitest";

import { newHex } from "../src/domain/model";
import type { Point } from "../src/domain/wire";
import { TOOL_BEHAVIORS } from "../src/tools/behaviors";
import type { Tool, ToolContext, ToolOutcome } from "../src/tools/context";
import { drawnOn, finishPolygon } from "../src/tools/polygon";
import type { Drawing } from "../src/tools/polygon";
import { note, poi, room } from "./domain-fixtures";
import { NO_MODIFIERS, SHIFT, at, fakeContext } from "./tools-fake-context";

function clickWith(ctx: ToolContext, tool: Tool, clicked: Point, shift: boolean): ToolOutcome {
  return TOOL_BEHAVIORS[tool].click(ctx, clicked, shift ? SHIFT : NO_MODIFIERS);
}

function doubleClickWithSelect(ctx: ToolContext, at: Point): ToolOutcome {
  const { doubleClick } = TOOL_BEHAVIORS.select;
  if (!doubleClick) {
    throw new Error("the select tool takes no double click");
  }

  return doubleClick(ctx, at);
}

describe("a click with a tool", () => {
  it("selects the object it hits with the select tool", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40)], { selection: ["x"] });

    expect(clickWith(fake.ctx, "select", { x: 10, y: 10 }, false)).toEqual({ select: ["r"] });
  });

  it("toggles the object it hits with Shift held", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40), room("s", 100, 0, 40, 40)], { selection: ["s"] });

    expect(clickWith(fake.ctx, "select", { x: 10, y: 10 }, true)).toEqual({ select: ["s", "r"] });
    expect(clickWith(fake.ctx, "select", { x: 110, y: 10 }, true)).toEqual({ select: [] });
  });

  it("clears the selection on empty board, unless Shift is held", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40)], { selection: ["r"] });

    expect(clickWith(fake.ctx, "select", { x: 500, y: 500 }, true).select).toBeUndefined();
    expect(clickWith(fake.ctx, "select", { x: 500, y: 500 }, false)).toEqual({ select: [] });
  });

  it("leaves the selection to a handle of the one selected object", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40)], { selection: ["r"] });

    expect(clickWith(fake.ctx, "select", { x: 0, y: 0 }, false)).toEqual({});
  });

  it("beckons the object it hits without selecting it, which ends the tool's turn", () => {
    const fake = fakeContext([room("r", 10, 20, 30, 40)], { selection: ["x"] });

    expect(clickWith(fake.ctx, "beckon", { x: 15, y: 25 }, false)).toEqual({ done: true });
    expect(fake.commands).toEqual([{ name: "beckon", target: { id: "r", x: 10, y: 20, w: 30, h: 40 } }]);
  });

  it("beckons the world point clicked on empty board", () => {
    const fake = fakeContext([room("r", 10, 20, 30, 40)]);

    clickWith(fake.ctx, "beckon", { x: 250.5, y: -60 }, false);

    expect(fake.commands).toEqual([{ name: "beckon", target: { x: 250.5, y: -60, w: 0, h: 0 } }]);
  });

  it("places a room with the room tool on empty board, which ends the tool's turn", () => {
    const fake = fakeContext([]);

    expect(clickWith(fake.ctx, "room", { x: 100, y: 100 }, false)).toMatchObject({ ops: [{ type: "add", object: { kind: "room" } }], done: true });
  });

  it("selects an object with the room tool instead of placing one, which ends the tool's turn", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40)]);

    expect(clickWith(fake.ctx, "room", { x: 10, y: 10 }, false)).toEqual({ select: ["r"], done: true });
  });

  it("leaves a placing tool's turn going on a click on empty board that selects nothing", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40)], { selection: ["r"] });

    expect(clickWith(fake.ctx, "line", { x: 100, y: 100 }, false)).toEqual({ select: [], done: false });
  });

  it("places a note with the note tool, asking for its page", () => {
    const fake = fakeContext([]);

    const placed = clickWith(fake.ctx, "note", { x: 10, y: 10 }, false);

    const [added] = placed.ops ?? [];
    expect(added).toMatchObject({ type: "add", object: { kind: "note" } });
    expect(placed).toMatchObject({ done: true, editNote: { id: added?.type === "add" ? added.object.id : "" } });
  });

  it("selects a hex with the hex tool, and places one anywhere else", () => {
    const fake = fakeContext([{ ...newHex("h", { x: 100, y: 100 }, {}), z: 1 }]);

    expect(clickWith(fake.ctx, "hex", { x: 100, y: 100 }, false)).toEqual({ select: ["h"], done: true });
    expect(clickWith(fake.ctx, "hex", { x: 300, y: 300 }, false)).toMatchObject({ ops: [{ type: "add", object: { kind: "hex" } }], done: true });
  });

  it("selects a POI with the POI tool, and places one anywhere else", () => {
    const fake = fakeContext([poi("p", 0, 0), room("r", 100, 100, 40, 40)]);

    expect(clickWith(fake.ctx, "poi", { x: 5, y: 5 }, false)).toEqual({ select: ["p"], done: true });
    expect(clickWith(fake.ctx, "poi", { x: 120, y: 120 }, false)).toMatchObject({ ops: [{ type: "add", object: { kind: "poi" } }], done: true });
  });

  it("starts a polygon with the room tool set to polygon", () => {
    const fake = fakeContext([], { style: { shape: "poly" } });

    const started = clickWith(fake.ctx, "room", { x: 12, y: 18 }, false);

    expect(started.mode?.overlay(fake.ctx)).toEqual({ drawing: [{ x: 12, y: 18 }] });
    expect(started.ops).toBeUndefined();

    const drawn = started.mode?.click(fake.ctx, { x: 112, y: 18 }, NO_MODIFIERS).mode?.click(fake.ctx, { x: 112, y: 118 }, NO_MODIFIERS).mode;
    const finished = drawn?.confirm?.(fake.ctx);
    expect(finished?.mode).toBeUndefined();
    expect(finished).toMatchObject({ ops: [{ type: "add", object: { kind: "room", props: { shape: "poly" } } }], done: true });
  });

  it("clears the selection on the click that starts a polygon away from it", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40)], { selection: ["r"], style: { shape: "poly" } });

    expect(clickWith(fake.ctx, "room", { x: 100, y: 100 }, false)).toMatchObject({ select: [], mode: {} });
  });

  it("starts a measurement with the ruler, ending it on the next click", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40)], { selection: ["r"] });

    const measuring = clickWith(fake.ctx, "ruler", { x: 100, y: 100 }, false);
    expect(measuring.select).toEqual([]);
    expect(measuring.mode?.overlay(fake.ctx)).toEqual({ ruler: { from: { x: 100, y: 100 }, to: { x: 100, y: 100 }, text: "0 sq", step: null } });

    const moved = measuring.mode?.hover?.(fake.ctx, at(130, 140));
    expect(moved?.overlay(fake.ctx)).toEqual({ ruler: { from: { x: 100, y: 100 }, to: { x: 130, y: 140 }, text: "5 sq", step: null } });
    expect(moved?.click(fake.ctx, { x: 130, y: 140 }, NO_MODIFIERS)).toEqual({ select: [], done: true });
  });
});

describe("the polygon being drawn", () => {
  const triangle: Drawing = {
    kind: "room",
    vertices: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ],
  };

  it("takes each click as a vertex", () => {
    const fake = fakeContext([room("r", 40, 40, 10, 10)]);

    expect(drawnOn(fake.ctx, triangle, { x: 45, y: 45 })?.vertices).toHaveLength(4);
  });

  it("is finished by a click on its first vertex", () => {
    expect(drawnOn(fakeContext([]).ctx, triangle, { x: 1, y: 1 })).toBeNull();
  });

  it("becomes one add, which ends the tool's turn", () => {
    const fake = fakeContext([]);

    expect(finishPolygon(fake.ctx, triangle)).toMatchObject({ ops: [{ type: "add", object: { kind: "room", props: { shape: "poly" } } }], done: true });
  });

  it("adds nothing with fewer than three vertices, leaving the tool's turn going", () => {
    const fake = fakeContext([]);

    expect(finishPolygon(fake.ctx, { kind: "room", vertices: triangle.vertices.slice(0, 2) })).toEqual({});
  });
});

describe("a double click with the select tool", () => {
  it("asks for a note's page with the caret where it was clicked", () => {
    const fake = fakeContext([note("n", 0, 0)]);

    expect(doubleClickWithSelect(fake.ctx, { x: 10, y: 10 })).toMatchObject({ editNote: { id: "n", caret: expect.any(Number) } });
  });

  it("removes a polygon vertex, offsetting the children so they stay put when the anchor moves", () => {
    const points = [{ x: 0, y: 0 }, { x: 1, y: 0.5 }, { x: 0.5, y: 1 }, { x: 0, y: 0.5 }];
    const fake = fakeContext([room("r", 40, 40, 100, 100, {}, { shape: "poly", points }), note("n", 20, 20, { parent: "r", w: 10, h: 10 })], { selection: ["r"] });

    expect(doubleClickWithSelect(fake.ctx, { x: 40, y: 40 })).toMatchObject({
      ops: [{ type: "update", id: "r", patch: { x: 40, y: 90 } }, { type: "update", id: "n", patch: { x: 20, y: -30 } }],
    });
  });

  it("keeps a polygon's last three vertices, changing nothing", () => {
    const points = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }];
    const fake = fakeContext([room("r", 40, 40, 100, 100, {}, { shape: "poly", points })], { selection: ["r"] });

    expect(doubleClickWithSelect(fake.ctx, { x: 40, y: 40 })).toEqual({});
  });

  it("does nothing on empty board", () => {
    const fake = fakeContext([]);

    expect(doubleClickWithSelect(fake.ctx, { x: 10, y: 10 })).toEqual({});
    expect(fake.commands).toEqual([]);
  });
});
