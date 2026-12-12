import { describe, expect, it } from "vitest";

import type { Point } from "../src/domain/wire";
import { TOOL_BEHAVIORS } from "../src/tools/behaviors";
import type { Mode, Tool, ToolContext } from "../src/tools/context";
import { drawnOn, finishPolygon } from "../src/tools/polygon";
import type { Drawing } from "../src/tools/polygon";
import { note, poi, room } from "./domain-fixtures";
import { NO_MODIFIERS, SHIFT, at, fakeContext } from "./tools-fake-context";

function clickWith(ctx: ToolContext, tool: Tool, clicked: Point, shift: boolean): Mode | null {
  return TOOL_BEHAVIORS[tool].click(ctx, clicked, shift ? SHIFT : NO_MODIFIERS);
}

function doubleClickWithSelect(ctx: ToolContext, at: Point): void {
  const { doubleClick } = TOOL_BEHAVIORS.select;
  if (!doubleClick) {
    throw new Error("the select tool takes no double click");
  }

  doubleClick(ctx, at);
}

describe("a click with a tool", () => {
  it("selects the object it hits with the select tool", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40)], { selection: ["x"] });

    clickWith(fake.ctx, "select", { x: 10, y: 10 }, false);

    expect(fake.ctx.selection).toEqual(["r"]);
  });

  it("toggles the object it hits with Shift held", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40), room("s", 100, 0, 40, 40)], { selection: ["s"] });

    clickWith(fake.ctx, "select", { x: 10, y: 10 }, true);
    expect(fake.ctx.selection).toEqual(["s", "r"]);

    clickWith(fake.ctx, "select", { x: 110, y: 10 }, true);
    expect(fake.ctx.selection).toEqual(["r"]);
  });

  it("clears the selection on empty board, unless Shift is held", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40)], { selection: ["r"] });

    clickWith(fake.ctx, "select", { x: 500, y: 500 }, true);
    expect(fake.ctx.selection).toEqual(["r"]);

    clickWith(fake.ctx, "select", { x: 500, y: 500 }, false);
    expect(fake.ctx.selection).toEqual([]);
  });

  it("beckons the object it hits without selecting it, which ends the tool's turn", () => {
    const fake = fakeContext([room("r", 10, 20, 30, 40)], { selection: ["x"] });

    clickWith(fake.ctx, "beckon", { x: 15, y: 25 }, false);

    expect(fake.commands).toEqual([{ name: "beckon", target: { id: "r", x: 10, y: 20, w: 30, h: 40 } }, { name: "toolDone" }]);
    expect(fake.ctx.selection).toEqual(["x"]);
  });

  it("beckons the world point clicked on empty board", () => {
    const fake = fakeContext([room("r", 10, 20, 30, 40)]);

    clickWith(fake.ctx, "beckon", { x: 250.5, y: -60 }, false);

    expect(fake.commands).toEqual([{ name: "beckon", target: { x: 250.5, y: -60, w: 0, h: 0 } }, { name: "toolDone" }]);
  });

  it("places a room with the room tool on empty board, which ends the tool's turn", () => {
    const fake = fakeContext([]);

    clickWith(fake.ctx, "room", { x: 100, y: 100 }, false);

    expect(fake.submitted()).toMatchObject([[{ type: "add", object: { kind: "room" } }]]);
    expect(fake.commands.at(-1)).toEqual({ name: "toolDone" });
  });

  it("selects an object with the room tool instead of placing one", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40)]);

    clickWith(fake.ctx, "room", { x: 10, y: 10 }, false);

    expect(fake.submitted()).toEqual([]);
    expect(fake.commands).toEqual([{ name: "select", ids: ["r"] }, { name: "toolDone" }]);
  });

  it("ends the note tool's turn before asking for the placed note's focus", () => {
    const fake = fakeContext([]);

    clickWith(fake.ctx, "note", { x: 10, y: 10 }, false);

    const [added] = fake.submitted()[0] ?? [];
    expect(added).toMatchObject({ type: "add", object: { kind: "note" } });
    expect(fake.commands.slice(1)).toEqual([{ name: "toolDone" }, { name: "requestNote", id: added?.type === "add" ? added.object.id : "", caret: undefined }]);
  });

  it("selects a POI with the POI tool, and places one anywhere else", () => {
    const fake = fakeContext([poi("p", 0, 0), room("r", 100, 100, 40, 40)]);

    clickWith(fake.ctx, "poi", { x: 5, y: 5 }, false);
    clickWith(fake.ctx, "poi", { x: 120, y: 120 }, false);

    expect(fake.commands[0]).toEqual({ name: "select", ids: ["p"] });
    expect(fake.submitted()).toMatchObject([[{ type: "add", object: { kind: "poi" } }]]);
  });

  it("starts a polygon with the room tool set to polygon", () => {
    const fake = fakeContext([], { style: { shape: "poly" } });

    const started = clickWith(fake.ctx, "room", { x: 12, y: 18 }, false);

    expect(started?.overlay(fake.ctx)).toEqual({ drawing: [{ x: 12, y: 18 }] });
    expect(fake.commands).toEqual([]);

    const drawn = started?.click(fake.ctx, { x: 112, y: 18 }, NO_MODIFIERS)?.click(fake.ctx, { x: 112, y: 118 }, NO_MODIFIERS);
    expect(drawn?.confirm?.(fake.ctx)).toBeNull();
    expect(fake.submitted()).toMatchObject([[{ type: "add", object: { kind: "room", props: { shape: "poly" } } }]]);
  });

  it("starts a measurement with the ruler, ending it on the next click", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40)], { selection: ["r"] });

    const measuring = clickWith(fake.ctx, "ruler", { x: 100, y: 100 }, false);
    expect(fake.ctx.selection).toEqual([]);
    expect(measuring?.overlay(fake.ctx)).toEqual({ ruler: { from: { x: 100, y: 100 }, to: { x: 100, y: 100 }, text: "0.00" } });

    const moved = measuring?.hover?.(fake.ctx, at(130, 140));
    expect(moved?.overlay(fake.ctx)).toEqual({ ruler: { from: { x: 100, y: 100 }, to: { x: 130, y: 140 }, text: "50.00" } });
    expect(moved?.click(fake.ctx, { x: 130, y: 140 }, NO_MODIFIERS)).toBeNull();
    expect(fake.commands.at(-1)).toEqual({ name: "toolDone" });
    expect(fake.submitted()).toEqual([]);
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

    finishPolygon(fake.ctx, triangle);

    expect(fake.submitted()).toMatchObject([[{ type: "add", object: { kind: "room", props: { shape: "poly" } } }]]);
    expect(fake.commands.at(-1)).toEqual({ name: "toolDone" });
  });

  it("adds nothing with fewer than three vertices", () => {
    const fake = fakeContext([]);

    finishPolygon(fake.ctx, { kind: "room", vertices: triangle.vertices.slice(0, 2) });

    expect(fake.commands).toEqual([]);
  });
});

describe("a double click with the select tool", () => {
  it("asks for a note's focus with the caret where it was clicked", () => {
    const fake = fakeContext([note("n", 0, 0)]);

    doubleClickWithSelect(fake.ctx, { x: 10, y: 10 });

    expect(fake.commands).toMatchObject([{ name: "requestNote", id: "n" }]);
  });

  it("removes a polygon vertex, offsetting the children so they stay put when the anchor moves", () => {
    const points = [{ x: 0, y: 0 }, { x: 1, y: 0.5 }, { x: 0.5, y: 1 }, { x: 0, y: 0.5 }];
    const fake = fakeContext([room("r", 40, 40, 100, 100, {}, { shape: "poly", points }), note("n", 20, 20, { parent: "r", w: 10, h: 10 })], { selection: ["r"] });

    doubleClickWithSelect(fake.ctx, { x: 40, y: 40 });

    expect(fake.submitted()).toMatchObject([[{ type: "update", id: "r", patch: { x: 40, y: 90 } }, { type: "update", id: "n", patch: { x: 20, y: -30 } }]]);
  });

  it("does nothing on empty board", () => {
    const fake = fakeContext([]);

    doubleClickWithSelect(fake.ctx, { x: 10, y: 10 });

    expect(fake.commands).toEqual([]);
  });
});
