import { describe, expect, it } from "vitest";

import { GRID_PERIOD, worldAnchor } from "../src/domain/geometry";
import { HEX_RATIO } from "../src/domain/hex";
import { applyToObjects, newHex } from "../src/domain/model";
import { droppedImageAdd, imageMarker } from "../src/domain/image-add";
import type { LineProps, Point, RoomProps } from "../src/domain/wire";
import { TOOL_BEHAVIORS } from "../src/tools/behaviors";
import type { Gesture, Tool } from "../src/tools/context";
import { selectedHandles } from "../src/tools/handles";
import { frame, line, note, objectsOf, poi, room } from "./domain-fixtures";
import { NO_MODIFIERS, SHIFT, at, fakeContext } from "./tools-fake-context";

type Fake = ReturnType<typeof fakeContext>;

// Presses with `tool` at `from`, showing the gesture's preview as the board would, and moves through `path`.
function drag(fake: Fake, tool: Tool, from: Point, ...path: Point[]): Gesture {
  const gesture = TOOL_BEHAVIORS[tool].press?.(fake.ctx, at(from.x, from.y));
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

    expect(gesture.overlay?.()?.sizeReadout?.text).toBe("6 × 5 sq");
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
    const fake = fakeContext([]);
    const placeholder = droppedImageAdd("i", { width: 400, height: 200 }, { x: 0, y: 0 }, objectsOf(), 0);
    fake.holdImageAdd(placeholder);
    const corner = handleAt(fake, "corner", 2);

    const gesture = drag(fake, "select", corner, { x: corner.x + 20, y: corner.y + 10 });

    expect(gesture.preview).toBeUndefined();
    expect(gesture.overlay?.()).toBeUndefined();
    expect(gesture.release(NO_MODIFIERS)).toEqual([]);
    expect(fake.commands).toEqual([]);
  });

  it("moves a drop-point marker as a point in the world, snapped to the image half-grid", () => {
    const fake = fakeContext([room("r", 0, 0, 200, 200)], { grid: 20 });
    fake.holdImageMarker(imageMarker("i", { x: 100, y: 60 }, 20), "drop");

    drag(fake, "select", { x: 102, y: 62 }, { x: 133, y: 93 });

    expect(fake.commands).toMatchObject([{ name: "dragImageAdd", id: "i", object: { parent: "", x: 130, y: 90, w: 0, h: 0 } }]);
  });

  it("ends a marker's drag at the release, coming to its move as an update of it", () => {
    const fake = fakeContext([room("r", 0, 0, 200, 200)], { grid: 20 });
    fake.holdImageMarker(imageMarker("i", { x: 100, y: 60 }, 20), "drop");
    const gesture = drag(fake, "select", { x: 102, y: 62 }, { x: 133, y: 93 });

    expect(gesture.release(NO_MODIFIERS)).toEqual([{ type: "update", id: "i", kind: "image", patch: { parent: "", x: 130, y: 90 } }]);
    expect(fake.commands.at(-1)).toEqual({ name: "dragImageAdd", id: "i", object: null });
    expect(fake.ctx.shown.get("i")).toMatchObject({ x: 100, y: 60 });
  });

  it("ends a placeholder's drag at the release, coming to its move as an update of it", () => {
    const fake = fakeContext([room("r", 0, 0, 200, 200)]);
    fake.holdImageAdd(droppedImageAdd("i", { width: 400, height: 200 }, { x: 300, y: 100 }, objectsOf(), 0));
    const gesture = drag(fake, "select", { x: 310, y: 110 }, { x: 60, y: 70 });

    expect(gesture.release(NO_MODIFIERS)).toEqual([{ type: "update", id: "i", kind: "image", patch: { parent: "r", x: 50, y: 60 } }]);
    expect(fake.ctx.shown.get("i")).toMatchObject({ parent: "", x: 300, y: 100, w: 100, h: 50 });
  });

  it("comes to nothing for a placeholder dragged back to where it began", () => {
    const fake = fakeContext([]);
    fake.holdImageAdd(droppedImageAdd("i", { width: 400, height: 200 }, { x: 300, y: 100 }, objectsOf(), 0));
    const gesture = drag(fake, "select", { x: 310, y: 110 }, { x: 60, y: 70 }, { x: 310, y: 110 });
    const moves = fake.commands.length;

    expect(gesture.release(NO_MODIFIERS)).toEqual([]);
    expect(fake.commands.slice(moves)).toEqual([{ name: "dragImageAdd", id: "i", object: null }]);
  });

  it("puts a placeholder back where it was when its drag is abandoned", () => {
    const fake = fakeContext([]);
    fake.holdImageAdd(droppedImageAdd("i", { width: 400, height: 200 }, { x: 300, y: 100 }, objectsOf(), 0));
    const gesture = drag(fake, "select", { x: 310, y: 110 }, { x: 60, y: 70 });

    gesture.abandon?.();

    expect(fake.commands.at(-1)).toEqual({ name: "dragImageAdd", id: "i", object: null });
    expect(fake.ctx.shown.get("i")).toMatchObject({ x: 300, y: 100 });
  });

  it("comes to the box's place when a marker's box arrives mid-drag and the pointer then holds still", () => {
    const fake = fakeContext([]);
    const held = fake.holdImageMarker(imageMarker("i", { x: 100, y: 60 }, 0), "drop");
    const gesture = drag(fake, "select", { x: 102, y: 62 }, { x: 112, y: 72 });
    const box = droppedImageAdd("i", { width: 400, height: 200 }, { x: 100, y: 60 }, objectsOf(), 0);

    held.read(box, { ...box, x: 110, y: 70 });
    gesture.move(at(112, 72));

    expect(gesture.release(NO_MODIFIERS)).toEqual([{ type: "update", id: "i", kind: "image", patch: { parent: "", x: 110, y: 70 } }]);
  });

  it("carries on a drag begun on a marker with the box that replaced it, from the box's own grab", () => {
    const fake = fakeContext([]);
    const held = fake.holdImageMarker(imageMarker("i", { x: 100, y: 60 }, 0), "drop");
    const gesture = drag(fake, "select", { x: 102, y: 62 }, { x: 112, y: 72 });

    held.read(droppedImageAdd("i", { width: 400, height: 200 }, { x: 100, y: 60 }, objectsOf(), 0));
    gesture.move(at(122, 82));

    expect(fake.commands.at(-1)).toMatchObject({ name: "dragImageAdd", id: "i", object: { x: 110, y: 70, w: 100, h: 50 } });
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

    expect(fake.commands.filter((command) => command.name === "select")).toEqual([]);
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

describe("a line end released on a pending image", () => {
  // With a `z` of its own, as one sent back has ([UI-5l]), so another object can be above it.
  const image = { ...droppedImageAdd("i", { width: 400, height: 200 }, { x: 100, y: 100 }, objectsOf(), 0), z: 1 };
  const onImage = { x: 150, y: 125 };
  const nearImage = { x: 203, y: 125 };
  const away = { x: 40, y: 40 };
  const refusal = { name: "refuseImageAttach" };

  function pending(...objects: Parameters<typeof fakeContext>[0]): Fake {
    const fake = fakeContext(objects);
    fake.holdImageAdd(image);

    return fake;
  }

  function drawn(fake: Fake, from: Point, to: Point) {
    return drag(fake, "line", from, to).release(NO_MODIFIERS);
  }

  it.each([
    ["its last end", away, onImage],
    ["its first end", onImage, away],
    ["both ends", onImage, { x: 120, y: 110 }],
    ["its last end within snap reach", away, nearImage],
  ])("refuses a drawn line with %s on the image", (_case, from, to) => {
    const fake = pending();

    expect(drawn(fake, from, to)).toEqual([]);
    expect(fake.commands).toEqual([refusal]);
    expect(fake.ctx.selection).toEqual(["i"]);
  });

  it("draws nothing and refuses nothing for a click without a drag", () => {
    const fake = pending();

    expect(drag(fake, "line", onImage).release(NO_MODIFIERS)).toEqual([]);
    expect(fake.commands).toEqual([]);
  });

  it("does not attach to what is beneath the image instead", () => {
    const fake = pending(room("r", 0, 0, 300, 300));

    expect(drawn(fake, { x: 20, y: 20 }, onImage)).toEqual([]);
    expect(fake.commands).toEqual([refusal]);
  });

  it.each([
    ["over the image under the pointer", note("n", 140, 115, { w: 20, h: 20, z: 5 }), onImage],
    ["nearer than the image", note("n", 204, 115, { w: 20, h: 20 }), nearImage],
  ])("attaches to an object %s", (_case, other, to) => {
    const fake = pending(other);

    expect(drawn(fake, away, to)).toMatchObject([{ type: "add", object: { props: { points: [{}, { object: "n" }] } } }]);
    expect(fake.commands).toEqual([]);
  });

  function selectedRope(): Fake {
    const fake = pending(line("l", 40, 40, [{ dx: 0, dy: 0 }, { dx: 20, dy: 0 }]));
    fake.ctx.select(["l"]);
    fake.commands.length = 0;

    return fake;
  }

  it.each([
    ["on the image", onImage],
    ["within snap reach of the image", nearImage],
  ])("refuses a line end dragged %s", (_case, to) => {
    const fake = selectedRope();
    const gesture = drag(fake, "select", { x: 60, y: 40 }, to);

    expect(gesture.release(NO_MODIFIERS)).toEqual([]);
    expect(fake.commands).toEqual([refusal]);
    expect(fake.ctx.selection).toEqual(["l"]);
  });

  it("refuses nothing for an end dragged over the image and back to where it was", () => {
    const fake = selectedRope();
    const gesture = drag(fake, "select", { x: 60, y: 40 }, onImage, { x: 60, y: 40 });

    expect(gesture.release(NO_MODIFIERS)).toEqual([]);
    expect(fake.commands).toEqual([]);
  });

  it("leaves the ruler snapping to the image", () => {
    const fake = pending();
    const measuring = TOOL_BEHAVIORS.ruler.click({ ...fake.ctx, grid: () => 10 }, onImage, NO_MODIFIERS);

    expect(measuring.mode?.overlay({ ...fake.ctx, grid: () => 10 }).ruler?.from).toEqual({ x: 150, y: 125 });
    expect(fake.commands).not.toContainEqual(refusal);
  });
});

describe("moving and resizing a hex", () => {
  const keep = frame("keep", 80, 90, 300, 300);
  const tile = { ...newHex("tile", { x: 40, y: 50 }, {}), z: 1, parent: keep.id };

  it("includes the unchanged frame with the hex's new move coordinates", () => {
    const fake = fakeContext([keep, tile], { selection: [tile.id] });
    const gesture = drag(fake, "select", { x: 120, y: 140 }, { x: 135, y: 160 });

    expect(gesture.release(NO_MODIFIERS)).toEqual([
      { type: "update", id: tile.id, kind: "hex", patch: { parent: keep.id, x: tile.x + 15, y: tile.y + 20 } },
    ]);
  });

  it("includes the unchanged frame when a resize moves the hex's anchor", () => {
    const fake = fakeContext([keep, tile], { selection: [tile.id], grid: GRID_PERIOD });
    const corner = handleAt(fake, "corner", 0);
    const gesture = drag(fake, "select", corner, { x: corner.x - 12, y: corner.y });

    const [op] = gesture.release(NO_MODIFIERS);
    expect(op).toMatchObject({ type: "update", id: tile.id, kind: "hex", patch: { parent: keep.id, x: tile.x - 12, w: 52 } });
    expect(op?.type === "update" ? op.patch.y : undefined).toBeCloseTo(tile.y - 12 * HEX_RATIO);
  });

  it("keeps a peer reparent when resizing a note in a hex", () => {
    const hex = { ...newHex("tile", { x: 120, y: 120 }, {}), z: 1, x: 100, y: 100 };
    const scrap = note("scrap", 5, 5, { parent: hex.id, w: 20, h: 20 });
    const fake = fakeContext([hex, scrap], { selection: [scrap.id] });
    const corner = handleAt(fake, "corner", 0);
    const gesture = drag(fake, "select", corner, { x: corner.x + 3, y: corner.y + 3 });

    fake.receive({ ...scrap, parent: "", x: 105, y: 105 });
    gesture.reshow?.();
    expect(fake.ctx.shown.get(scrap.id)?.parent).toBe("");

    const [op] = gesture.release(NO_MODIFIERS);
    if (op?.type !== "update") {
      throw new Error("expected a resize update");
    }

    const objects = objectsOf(hex, { ...scrap, parent: "", x: 105, y: 105 });
    applyToObjects(objects, op, []);
    expect(objects.get(scrap.id)?.parent).toBe("");
    expect(worldAnchor(objects.get(scrap.id)!, objects)).toEqual({ x: 108, y: 108 });
  });

  it.each([
    { destination: "its selected frame", follows: true },
    { destination: "the world", follows: false },
  ])("updates the dragged hex's group root when a peer reparents it to $destination", ({ follows }) => {
    const frame = { ...keep, x: -100, y: -100 };
    const world = { ...tile, parent: "", x: 7, y: 4 };
    const nested = { ...world, parent: frame.id, x: 107, y: 104 };
    const fake = fakeContext([frame, follows ? world : nested], { selection: [tile.id, frame.id], grid: GRID_PERIOD });
    const gesture = drag(fake, "select", { x: 27, y: 4 + tile.h / 2 }, { x: 53, y: 22 + tile.h / 2 });

    fake.receive(follows ? nested : world);
    gesture.reshow?.();

    const center = () => fake.ctx.entryOf(tile.id)!.center;
    expect(center().x).toBeCloseTo(50);
    expect(center().y).toBeCloseTo(40 * HEX_RATIO);
    expect(gesture.preview!.patches.has(tile.id)).toBe(!follows);
    expect(gesture.guide?.()).toEqual({ kind: "hex", orientation: "flat", size: 40 });

    const issued = gesture.release(NO_MODIFIERS);
    expect(issued.map((op) => "id" in op && op.id)).toEqual(follows ? [frame.id] : [tile.id, frame.id]);
    expect(center().x).toBeCloseTo(50);
    expect(center().y).toBeCloseTo(40 * HEX_RATIO);
  });

  it("lets an unselected hex carry a selected child with the selected frame after a peer reparent", () => {
    const hex = { ...tile, x: 20, y: 20 };
    const scrap = note("scrap", 108, 121, { w: 10, h: 10 });
    const fake = fakeContext([keep, hex, scrap], { selection: [scrap.id, keep.id] });
    const gesture = drag(fake, "select", { x: 113, y: 126 }, { x: 139, y: 144 });

    fake.receive({ ...scrap, parent: hex.id, x: 8, y: 11 });
    gesture.reshow?.();

    expect(fake.ctx.entryOf(scrap.id)?.center).toEqual({ x: 139, y: 144 });
    expect(gesture.release(NO_MODIFIERS)).toEqual([
      { type: "update", id: keep.id, kind: "frame", patch: { parent: "", x: 106, y: 108 } },
    ]);
  });

  it("keeps a child's drop in the hex's coordinates if a peer reparents the child before it applies", () => {
    const hex = { ...tile, parent: "", x: 100, y: 100 };
    const scrap = note("scrap", 8, 11, { parent: hex.id, w: 10, h: 10 });
    const fake = fakeContext([hex, scrap], { selection: [scrap.id] });
    const gesture = drag(fake, "select", { x: 113, y: 116 }, { x: 118, y: 116 });
    const [move] = gesture.release(NO_MODIFIERS);
    if (move?.type !== "update") {
      throw new Error("expected a move update");
    }

    const objects = objectsOf(hex, { ...scrap, parent: "", x: 108, y: 111 });
    applyToObjects(objects, move, []);
    expect(worldAnchor(objects.get(scrap.id)!, objects)).toEqual({ x: 113, y: 111 });
    expect(move.patch).toEqual({ parent: hex.id, x: 13, y: 11 });
  });

  it("reshows and releases a mixed drag on the resized lead hex's live lattice", () => {
    const lead = { ...newHex("lead", { x: 80, y: 52 }, {}), z: 1 };
    const other = poi("other", 150, 100);
    const fake = fakeContext([lead, other], { selection: [lead.id, other.id], grid: GRID_PERIOD });
    const gesture = drag(fake, "select", { x: 80, y: 52 }, { x: 106, y: 70 });
    expect(gesture.guide?.()).toEqual({ kind: "hex", orientation: "flat", size: 40 });

    const edited = { ...lead, x: 62, y: 35, w: 60 * HEX_RATIO, h: 60, props: { ...lead.props, orientation: "pointy" as const } };
    fake.receive(edited);
    gesture.reshow?.();

    const shown = fake.ctx.shown.get(lead.id)!;
    expect(gesture.guide?.()).toEqual({ kind: "hex", orientation: "pointy", size: 60 });
    expect(shown.x + shown.w / 2).toBeCloseTo(2 * edited.w);
    expect(shown.y + shown.h / 2).toBeCloseTo(75);
    const otherShown = fake.ctx.shown.get(other.id)!;
    expect(otherShown.x).toBeCloseTo(other.x + shown.x - edited.x);
    expect(otherShown.y).toBeCloseTo(other.y + shown.y - edited.y);
    expect(gesture.release(NO_MODIFIERS)).toEqual([
      { type: "update", id: lead.id, kind: "hex", patch: { parent: "", x: shown.x, y: shown.y } },
      { type: "update", id: other.id, kind: "poi", patch: { parent: "", x: otherShown.x, y: otherShown.y } },
    ]);
  });
});

describe("the placing tools' gestures", () => {
  it("draws a room, showing its size until it adds it", () => {
    const fake = fakeContext([]);

    const gesture = drag(fake, "room", { x: 0, y: 0 }, { x: 30, y: 20 });

    expect(gesture.overlay?.()?.sizeReadout?.text).toBe("3 × 2 sq");
    expect(gesture.release(NO_MODIFIERS)).toMatchObject([{ type: "add", object: { kind: "room", x: 0, y: 0, w: 30, h: 20 } }]);
  });

  it("reads a room being drawn in the scale of the frame holding its centre, and a frame in the chamber's", () => {
    const crypt = frame("c", 0, 0, 200, 150, {}, { square_scale: { amount: 1.5, unit: "m" } });
    const scales = { square_scale: { amount: 5, unit: "ft" }, hex_scale: null };

    expect(drag(fakeContext([crypt], { scales }), "room", { x: 20, y: 20 }, { x: 60, y: 50 }).overlay?.()?.sizeReadout?.text).toBe("6 × 4.5 m");
    expect(drag(fakeContext([crypt], { scales }), "frame", { x: 20, y: 20 }, { x: 60, y: 50 }).overlay?.()?.sizeReadout?.text).toBe("20 × 15 ft");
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
