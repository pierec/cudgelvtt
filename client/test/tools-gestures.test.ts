import { describe, expect, it } from "vitest";

import { droppedImageAdd } from "../src/domain/image-add";
import type { LineProps, Point, RoomProps } from "../src/domain/wire";
import type { Gesture, Tool } from "../src/tools/context";
import { toolGesture } from "../src/tools/gestures";
import { selectedHandles } from "../src/tools/handles";
import { frame, line, note, objectsOf, poi, room } from "./domain-fixtures";
import { NO_MODIFIERS, SHIFT, at, fakeContext } from "./tools-fake-context";

type Fake = ReturnType<typeof fakeContext>;

// Presses with `tool` at `from`, showing the gesture's preview as the board would, and moves through `path`.
function drag(fake: Fake, tool: Tool, from: Point, ...path: Point[]): Gesture {
  const gesture = toolGesture(fake.ctx, tool, at(from.x, from.y));
  if (!gesture) {
    throw new Error("no gesture");
  }

  if (gesture.preview) {
    fake.show(gesture.preview);
  }

  for (const point of path) {
    gesture.move(at(point.x, point.y));
  }

  return gesture;
}

function handleAt(fake: Fake, role: string, index = 0): Point {
  const handle = selectedHandles(fake.ctx).find((each) => each.role === role && each.index === index);
  if (!handle) {
    throw new Error(`no ${role} handle`);
  }

  return handle.at;
}

describe("the select tool's gestures", () => {
  it("moves an object by as much as the pointer travelled, selecting it", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40)]);

    const gesture = drag(fake, "select", { x: 10, y: 10 }, { x: 25, y: 30 });

    expect(fake.ctx.selection).toEqual(["r"]);
    expect(gesture.release(NO_MODIFIERS)).toMatchObject([{ type: "update", id: "r", patch: { x: 15, y: 20 } }]);
  });

  it("sends nothing for a move back to where it was pressed", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40)]);

    const gesture = drag(fake, "select", { x: 10, y: 10 }, { x: 25, y: 30 }, { x: 10, y: 10 });

    expect(gesture.release(NO_MODIFIERS)).toEqual([]);
  });

  it("resizes the one selected object by its corner, showing its size", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40)], { selection: ["r"] });
    const corner = handleAt(fake, "corner", 2);

    const gesture = drag(fake, "select", corner, { x: corner.x + 20, y: corner.y + 10 });

    expect(gesture.overlay?.()?.sizeReadout?.text).toBe("60 × 50");
    expect(gesture.release(NO_MODIFIERS)).toMatchObject([{ type: "update", id: "r", patch: { w: 60, h: 50 } }]);
  });

  it("keeps a room's children in place when its top-left corner moves its anchor", () => {
    const fake = fakeContext([room("r", 40, 40, 100, 80), note("n", 20, 20, { parent: "r", w: 10, h: 10 })], { selection: ["r"] });
    const corner = handleAt(fake, "corner", 0);

    const gesture = drag(fake, "select", corner, { x: corner.x - 20, y: corner.y - 10 });

    expect(fake.ctx.shown.get("n")).toMatchObject({ x: 40, y: 30 });
    expect(gesture.release(NO_MODIFIERS)).toMatchObject([
      { type: "update", id: "r", patch: { x: 20, y: 30, w: 120, h: 90 } },
      { type: "update", id: "n", patch: { x: 40, y: 30 } },
    ]);
  });

  const SQUARE = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

  it("keeps a room's children in place when a polygon vertex drag moves its anchor", () => {
    const fake = fakeContext([room("r", 40, 40, 100, 100, {}, { shape: "poly", points: SQUARE }), note("n", 20, 20, { parent: "r", w: 10, h: 10 })], { selection: ["r"] });
    const vertex = handleAt(fake, "vertex", 0);

    const gesture = drag(fake, "select", vertex, { x: vertex.x - 20, y: vertex.y - 10 });

    expect(fake.ctx.shown.get("n")).toMatchObject({ x: 40, y: 30 });
    expect(gesture.release(NO_MODIFIERS)).toMatchObject([
      { type: "update", id: "r", patch: { x: 20, y: 30 } },
      { type: "update", id: "n", patch: { x: 40, y: 30 } },
    ]);
  });

  it("sends only the room's update for a polygon vertex drag that keeps its anchor", () => {
    const fake = fakeContext([room("r", 40, 40, 100, 100, {}, { shape: "poly", points: SQUARE }), note("n", 20, 20, { parent: "r", w: 10, h: 10 })], { selection: ["r"] });
    const vertex = handleAt(fake, "vertex", 2);

    const gesture = drag(fake, "select", vertex, { x: vertex.x + 20, y: vertex.y + 10 });

    expect(gesture.release(NO_MODIFIERS)).toHaveLength(1);
  });

  it("moves the selection from a selected frame's empty interior", () => {
    const fake = fakeContext([frame("f", 0, 0, 200, 200)], { selection: ["f"] });

    const gesture = drag(fake, "select", { x: 100, y: 100 }, { x: 130, y: 110 });

    expect(gesture.release(NO_MODIFIERS)).toMatchObject([{ type: "update", id: "f", patch: { x: 30, y: 10 } }]);
  });

  it("box-selects from an unselected frame's empty interior", () => {
    const fake = fakeContext([frame("f", 0, 0, 200, 200), poi("p", 100, 100)]);

    const gesture = drag(fake, "select", { x: 90, y: 90 }, { x: 120, y: 120 });

    expect(gesture.release(NO_MODIFIERS)).toEqual([]);
    expect(fake.ctx.selection).toEqual(["p"]);
  });

  it("draws a frame that adopts the world-parented objects inside it in the same release", () => {
    const fake = fakeContext([room("r", 20, 20, 40, 40), note("n", 5, 5, { parent: "r", w: 10, h: 10 }), poi("out", 500, 500)]);

    const gesture = drag(fake, "frame", { x: 10, y: 10 }, { x: 210, y: 110 });
    const issued = gesture.release(NO_MODIFIERS);

    expect(issued).toMatchObject([
      { type: "add", object: { kind: "frame", x: 10, y: 10, w: 200, h: 100 } },
      { type: "update", id: "r", patch: { x: 10, y: 10 } },
    ]);
    expect(issued).toHaveLength(2);
  });

  it("leaves a pending image's corner drag inert", () => {
    const fake = fakeContext([], { imageSize: { width: 400, height: 200 } });
    fake.ctx.beginImageAdd(droppedImageAdd("i", { width: 400, height: 200 }, { x: 0, y: 0 }, objectsOf(), 0));
    const corner = handleAt(fake, "corner", 2);

    const gesture = drag(fake, "select", corner, { x: corner.x + 20, y: corner.y + 10 });

    expect(gesture.preview).toBeUndefined();
    expect(gesture.overlay?.()).toBeUndefined();
    expect(gesture.release(NO_MODIFIERS)).toEqual([]);
    expect(fake.ctx.imageAddObject("i")).toMatchObject({ x: 0, y: 0, w: 100, h: 50 });
    expect(fake.commands.filter((command) => command.name === "submit")).toEqual([]);
  });

  it("moves every selected object with the one dragged", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40), room("s", 100, 0, 40, 40)], { selection: ["r", "s"] });

    const gesture = drag(fake, "select", { x: 10, y: 10 }, { x: 20, y: 15 });

    expect(gesture.release(NO_MODIFIERS)).toMatchObject([
      { type: "update", id: "r", patch: { x: 10, y: 5 } },
      { type: "update", id: "s", patch: { x: 110, y: 5 } },
    ]);
  });

  it("selects what a marquee encloses, drawing the marquee meanwhile", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40), room("s", 100, 0, 40, 40)]);

    const gesture = drag(fake, "select", { x: -10, y: -10 }, { x: 50, y: 50 });

    expect(gesture.overlay?.()).toEqual({ marquee: [{ x: -10, y: -10 }, { x: 50, y: 50 }] });
    expect(gesture.release(NO_MODIFIERS)).toEqual([]);
    expect(fake.ctx.selection).toEqual(["r"]);
  });

  it("adds what a marquee encloses to the selection with Shift held", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40), room("s", 100, 0, 40, 40)], { selection: ["s"] });

    drag(fake, "select", { x: -10, y: -10 }, { x: 50, y: 50 }).release(SHIFT);

    expect(fake.ctx.selection).toEqual(["s", "r"]);
  });

  it("leaves the selection unchanged when moving the only selected object", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40)], { selection: ["r"] });

    drag(fake, "select", { x: 10, y: 10 }, { x: 25, y: 30 }, { x: 30, y: 35 }).release(NO_MODIFIERS);

    expect(fake.commands.filter((command) => command.name === "select" || command.name === "toggle")).toEqual([]);
  });

  it("leaves the selection unchanged for a Shift marquee enclosing nothing", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40), room("s", 100, 0, 40, 40)], { selection: ["s"] });

    drag(fake, "select", { x: 200, y: 200 }, { x: 250, y: 250 }).release(SHIFT);

    expect(fake.ctx.selection).toEqual(["s"]);
    expect(fake.commands.filter((command) => command.name === "select")).toEqual([]);
  });

  it("draws no marquee before the pointer moves", () => {
    const fake = fakeContext([]);

    expect(drag(fake, "select", { x: 0, y: 0 }).overlay?.()).toBeNull();
  });

  it("moves a bend of the selected line", () => {
    const bent = line("l", 0, 0, [{ dx: 0, dy: 0 }, { dx: 100, dy: 0 }], {}, [{ dx: 50, dy: 20 }]);
    const fake = fakeContext([bent], { selection: ["l"] });
    const bend = handleAt(fake, "bend");

    const [op] = drag(fake, "select", bend, { x: bend.x, y: bend.y + 10 }).release(NO_MODIFIERS);

    expect(op).toMatchObject({ type: "update", id: "l" });
    expect(op?.type === "update" && (op.patch.props as LineProps).bends).toEqual([{ dx: 50, dy: 30 }]);
  });

  it("moves the label of the one selected object", () => {
    const fake = fakeContext([room("r", 0, 0, 40, 40, {}, { label: "Hall" })], { selection: ["r"] });
    const label = fake.ctx.entryOf("r");
    const grabbed = label && "label" in label && label.label ? { x: label.label.x, y: label.label.y } : null;
    if (!grabbed) {
      throw new Error("no label");
    }

    const [op] = drag(fake, "select", grabbed, { x: grabbed.x + 5, y: grabbed.y + 3 }).release(NO_MODIFIERS);

    expect(op?.type === "update" && (op.patch.props as RoomProps).label_at).toEqual({ dx: 5, dy: 3 });
  });
});

describe("the placing tools' gestures", () => {
  it("draws a room, showing its size until it adds it", () => {
    const fake = fakeContext([]);

    const gesture = drag(fake, "room", { x: 0, y: 0 }, { x: 30, y: 20 });

    expect(gesture.overlay?.()?.sizeReadout?.text).toBe("30 × 20");
    expect(gesture.release(NO_MODIFIERS)).toMatchObject([{ type: "add", object: { kind: "room", x: 0, y: 0, w: 30, h: 20 } }]);
  });

  it("adds nothing for a room with no area", () => {
    const fake = fakeContext([]);

    const gesture = drag(fake, "room", { x: 0, y: 0 }, { x: 30, y: 0 });

    expect(gesture.overlay?.()).toBeNull();
    expect(gesture.release(NO_MODIFIERS)).toEqual([]);
  });

  it("draws a line's stroke as drawn, then adds the line", () => {
    const fake = fakeContext([]);

    const gesture = drag(fake, "line", { x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 });

    expect(gesture.overlay?.()?.stroke?.points).toEqual([
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 100, y: 0 },
    ]);
    expect(gesture.release(NO_MODIFIERS)).toMatchObject([{ type: "add", object: { kind: "line" } }]);
  });

  it("shows no stroke before the pointer moves", () => {
    expect(drag(fakeContext([]), "line", { x: 0, y: 0 }).overlay?.()).toBeNull();
  });

  it("pans the view by the pointer's travel on screen", () => {
    const fake = fakeContext([]);

    drag(fake, "pan", { x: 0, y: 0 }, { x: 10, y: 5 });

    expect(fake.view()).toMatchObject({ x: 40, y: 20 });
  });
});
