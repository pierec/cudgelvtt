import { describe, expect, it } from "vitest";

import { layout, noteText, pulsingMarkerIn } from "../src/render/layout";
import type { FrameItem, ImageItem, LineItem, MarkerLook, MarkerLooks, NoteItem, OutlinedItem, RenderItem } from "../src/render/layout";
import type { ImageObject, Point } from "../src/domain/wire";
import { PX_PER_UNIT } from "../src/domain/view";
import { fontSize, IMAGE_MARKER_SIZE, LINE_DECORATION_PIXELS, NOTE_PADDING, POI_ICON_MAX_SIZE, POI_LABEL_SIZE, ROOM_LABEL_SIZE } from "../src/render/style";
import { frame, poi, line, note, objectsOf, point, room } from "./domain-fixtures";

const textMeasure = (text: string, size: number): number => text.length * size * 0.5;

function only<T extends RenderItem>(items: RenderItem[]): T {
  expect(items).toHaveLength(1);
  return items[0] as T;
}

describe("layout of rooms and POIs", () => {
  it("gives a rect room its center, corners and rect outline", () => {
    const item = only<OutlinedItem>(layout(objectsOf(room("r", 10, 20, 100, 50)), textMeasure));

    expect(item).toMatchObject({ id: "r", kind: "room", rot: 0, center: { x: 60, y: 45 } });
    expect(item.corners).toEqual([{ x: 10, y: 20 }, { x: 110, y: 20 }, { x: 110, y: 70 }, { x: 10, y: 70 }]);
    expect(item.outline).toEqual(item.corners);
    expect(item.radii).toBeUndefined();
    expect(item.label).toBeUndefined();
  });

  it("turns corners and outline with the rotation", () => {
    const item = only<OutlinedItem>(layout(objectsOf(room("r", 0, 0, 100, 20, { rot: 90 })), textMeasure));

    expect(item.rot).toBe(90);
    expect(item.corners[0].x).toBeCloseTo(60);
    expect(item.corners[0].y).toBeCloseTo(-40);
    expect(item.outline[0]?.x).toBeCloseTo(60);
  });

  it("gives an ellipse room or POI radii and an empty outline", () => {
    const roomItem = only<OutlinedItem>(layout(objectsOf(room("s", 0, 0, 80, 40, {}, { shape: "ellipse" })), textMeasure));
    const poiItem = only<OutlinedItem>(layout(objectsOf(poi("p", 0, 0, { w: 80, h: 40 }, { shape: "ellipse" })), textMeasure));

    expect(roomItem.radii).toEqual({ x: 40, y: 20 });
    expect(roomItem.outline).toEqual([]);
    expect(poiItem.radii).toEqual({ x: 40, y: 20 });
    expect(poiItem.outline).toEqual([]);
  });

  it("gives a polygon its vertices", () => {
    const points = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }];
    const item = only<OutlinedItem>(layout(objectsOf(room("p", 10, 10, 100, 100, {}, { shape: "poly", points })), textMeasure));

    expect(item.outline).toEqual([{ x: 10, y: 10 }, { x: 110, y: 10 }, { x: 10, y: 110 }]);
    expect(item.radii).toBeUndefined();
  });

  it("places a child in its parent's frame", () => {
    const items = layout(objectsOf(room("r", 100, 100, 200, 200), poi("s", 10, 10, { w: 20, h: 20, parent: "r", z: 2 })), textMeasure);

    expect(items.map((item) => item.id)).toEqual(["r", "s"]);
    expect(items[1]?.center).toEqual({ x: 120, y: 120 });
  });

  it("orders items by z then id", () => {
    const items = layout(objectsOf(room("b", 0, 0, 1, 1, { z: 1 }), room("a", 0, 0, 1, 1, { z: 2 }), room("c", 0, 0, 1, 1, { z: 1 })), textMeasure);

    expect(items.map((item) => item.id)).toEqual(["b", "c", "a"]);
  });

  it("lays out every room below every non-room object", () => {
    const items = layout(objectsOf(room("r", 0, 0, 10, 10, { z: 1000 }), poi("gate", 0, 0, { z: -100 })), textMeasure);

    expect(items.map((item) => item.id)).toEqual(["r", "gate"]);
  });
});

describe("layout of labels", () => {
  it("centers a rect room's label on its center with the measured width", () => {
    const item = only<OutlinedItem>(layout(objectsOf(room("r", 0, 0, 100, 100, {}, { label: "Hall" })), textMeasure));

    expect(item.label).toMatchObject({ text: "Hall", x: 50, y: 50, size: ROOM_LABEL_SIZE, width: textMeasure("Hall", ROOM_LABEL_SIZE) });
  });

  it("moves a label by its offset", () => {
    const item = only<OutlinedItem>(layout(objectsOf(room("r", 0, 0, 100, 100, {}, { label: "Hall", label_at: { dx: 5, dy: -7 } })), textMeasure));

    expect(item.label).toMatchObject({ x: 55, y: 43 });
  });

  it("puts a POI's label just below its box", () => {
    const item = only<RenderItem>(layout(objectsOf(poi("f", 10, 20, {}, { label: "Door" })), textMeasure));

    expect(item.kind === "poi" && item.label).toMatchObject({ text: "Door", x: 15, size: POI_LABEL_SIZE });
    expect(item.kind === "poi" && item.label && item.label.y).toBeCloseTo(30 + POI_LABEL_SIZE * 0.8);
  });

  it("outlines a rect or polygon POI", () => {
    const rect = only<OutlinedItem>(layout(objectsOf(poi("f", 10, 20, { w: 20, h: 10 })), textMeasure));
    const triangle = only<OutlinedItem>(layout(objectsOf(poi("t", 0, 0, { w: 100, h: 100 }, { shape: "poly", points: [{ x: 0.5, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] })), textMeasure));

    expect(rect.outline).toEqual([{ x: 10, y: 20 }, { x: 30, y: 20 }, { x: 30, y: 30 }, { x: 10, y: 30 }]);
    expect(triangle.outline).toEqual([{ x: 50, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]);
  });

  it("draws a point POI as a dot of fixed on-screen size, labelled below it", () => {
    const labelled = { ...point("w", 150, 120), props: { shape: "point" as const, label: "Well", color: "#fff" } };
    const near = only<OutlinedItem>(layout(objectsOf(labelled), textMeasure, 1));
    const zoomed = only<OutlinedItem>(layout(objectsOf(labelled), textMeasure, 2));

    expect(near.center).toEqual({ x: 150, y: 120 });
    expect(near.outline).toEqual([]);
    expect(near.radii).toEqual({ x: 5, y: 5 });
    expect(zoomed.radii).toEqual({ x: 2.5, y: 2.5 });
    expect(near.label?.y).toBeCloseTo(125 + POI_LABEL_SIZE * 0.8);
    expect(zoomed.label?.y).toBeCloseTo(122.5 + POI_LABEL_SIZE * 0.8);
  });

  it("omits an empty label", () => {
    expect(only<RenderItem>(layout(objectsOf(poi("f", 0, 0)), textMeasure))).not.toHaveProperty("label");
  });
});

describe("layout of POI icons", () => {
  it("leaves a POI without an icon without one", () => {
    expect(only<OutlinedItem>(layout(objectsOf(poi("f", 0, 0)), textMeasure))).not.toHaveProperty("icon");
  });

  it("centers a rect POI's icon on its box at three quarters of its shorter side", () => {
    const item = only<OutlinedItem>(layout(objectsOf(poi("f", 10, 20, { w: 40, h: 8 }, { icon: "star" })), textMeasure));

    expect(item.icon).toEqual({ shape: "star", x: 30, y: 24, size: 6 });
  });

  it("caps a large POI's icon at one world size, whatever the zoom", () => {
    const hall = poi("h", 0, 0, { w: 60, h: 80 }, { icon: "cross" });

    expect(only<OutlinedItem>(layout(objectsOf(hall), textMeasure, 1)).icon?.size).toBe(POI_ICON_MAX_SIZE);
    expect(only<OutlinedItem>(layout(objectsOf(hall), textMeasure, 8)).icon?.size).toBe(POI_ICON_MAX_SIZE);
  });

  it("centers a polygon POI's icon on its centroid, or on its box when the centroid falls outside", () => {
    const triangle = only<OutlinedItem>(layout(objectsOf(poi("t", 0, 0, { w: 90, h: 90 }, { shape: "poly", icon: "circle", points: [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] })), textMeasure));
    const notch = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 0.2 }, { x: 0.2, y: 0.2 }, { x: 0.2, y: 0.8 }, { x: 1, y: 0.8 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
    const hook = only<OutlinedItem>(layout(objectsOf(poi("c", 0, 0, { w: 100, h: 100 }, { shape: "poly", icon: "circle", points: notch })), textMeasure));

    expect(triangle.icon?.x).toBeCloseTo(30);
    expect(triangle.icon?.y).toBeCloseTo(60);
    expect(hook.icon).toMatchObject({ x: 50, y: 50 });
  });

  it("draws a point POI's icon in place of its dot at one screen size, the label below it", () => {
    const well = { ...point("w", 150, 120), props: { shape: "point" as const, label: "Well", color: "#fff", icon: "star" as const } };
    const near = only<OutlinedItem>(layout(objectsOf(well), textMeasure, 1));
    const zoomed = only<OutlinedItem>(layout(objectsOf(well), textMeasure, 2));

    expect(near.radii).toEqual({ x: 10, y: 10 });
    expect(near.icon).toEqual({ shape: "star", x: 150, y: 120, size: 20 });
    expect(zoomed.icon?.size).toBe(10);
    expect(near.label?.y).toBeCloseTo(130 + POI_LABEL_SIZE * 0.8);
  });
});

describe("layout of lines", () => {
  it("resolves ends and path, with corners widened by half the width", () => {
    const item = only<LineItem>(layout(objectsOf(line("l", 10, 10, [{ dx: 0, dy: 0 }, { dx: 100, dy: 0 }], { props: { weight: "bold", dash: "solid", color: "#000", label: "", points: [{ dx: 0, dy: 0 }, { dx: 100, dy: 0 }] } })), textMeasure, 0.5));

    expect(item.ends).toEqual([{ x: 10, y: 10 }, { x: 110, y: 10 }]);
    expect(item.path).toEqual(item.ends);
    expect(item.width).toBe(5);
    expect(item.center).toEqual({ x: 60, y: 10 });
    expect(item.corners).toEqual([{ x: 7.5, y: 7.5 }, { x: 112.5, y: 7.5 }, { x: 112.5, y: 12.5 }, { x: 7.5, y: 12.5 }]);
  });

  it("keeps a weight's width the same on screen at every zoom", () => {
    const at = (zoom: number): number => only<LineItem>(layout(objectsOf(line("l", 0, 0, [{ dx: 0, dy: 0 }, { dx: 100, dy: 0 }])), textMeasure, zoom)).width * zoom;

    expect(at(0.25)).toBeCloseTo(at(4));
  });

  it("offers a bend handle at each bend and a handle mid-span on each span", () => {
    const item = only<LineItem>(layout(objectsOf(line("l", 0, 0, [{ dx: 0, dy: 0 }, { dx: 200, dy: 0 }], {}, [{ dx: 100, dy: 50 }])), textMeasure));

    expect(item.bends).toEqual([{ x: 100, y: 50 }]);
    expect(item.middles).toHaveLength(2);
    expect(item.middles[0]!.x).toBeGreaterThan(0);
    expect(item.middles[0]!.x).toBeLessThan(100);
    expect(item.middles[1]!.x).toBeGreaterThan(100);
  });

  it("follows an attached end to its object's center", () => {
    const objects = objectsOf(note("n", 100, 100), line("l", 0, 0, [{ dx: 0, dy: 0 }, { object: "n" }], { z: 2 }));
    const item = layout(objects, textMeasure)[1] as LineItem;

    expect(item.ends[1]).toEqual({ x: 150, y: 130 });
  });

  it("curves through a bend", () => {
    const item = only<LineItem>(layout(objectsOf(line("l", 0, 0, [{ dx: 0, dy: 0 }, { dx: 100, dy: 50 }], {}, [{ dx: 75, dy: 0 }])), textMeasure));

    expect(item.path.length).toBeGreaterThan(2);
    expect(item.path[0]).toEqual({ x: 0, y: 0 });
    expect(item.path.at(-1)).toEqual({ x: 100, y: 50 });
  });

  it("lays out no rails or ticks for an undecorated line", () => {
    const item = only<LineItem>(layout(objectsOf(line("l", 0, 0, [{ dx: 0, dy: 0 }, { dx: 100, dy: 0 }])), textMeasure));

    expect(item).not.toHaveProperty("rails");
    expect(item).not.toHaveProperty("ticks");
  });

  it("lays out a double line's rails a fixed on-screen distance either side of its path", () => {
    const object = line("l", 0, 0, [{ dx: 0, dy: 0 }, { dx: 100, dy: 0 }]);
    const double = { ...object, props: { ...object.props, decorations: ["double" as const] } };
    const near = only<LineItem>(layout(objectsOf(double), textMeasure, 1));
    const far = only<LineItem>(layout(objectsOf(double), textMeasure, 0.5));
    const gap = LINE_DECORATION_PIXELS.railGap;

    expect(near.rails?.map((rail) => rail.map((point) => point.y))).toEqual([[gap / 2, gap / 2], [-gap / 2, -gap / 2]]);
    expect(far.rails?.map((rail) => rail[0]!.y)).toEqual([gap, -gap]);
    expect(near).not.toHaveProperty("ticks");
  });

  it("lays out a crossed line's ticks across its path, a fixed on-screen length", () => {
    const object = line("l", 0, 0, [{ dx: 0, dy: 0 }, { dx: 100, dy: 0 }]);
    const crossed = { ...object, props: { ...object.props, decorations: ["crossed" as const] } };
    const near = only<LineItem>(layout(objectsOf(crossed), textMeasure, 1));
    const far = only<LineItem>(layout(objectsOf(crossed), textMeasure, 0.5));
    const lengthOf = ([from, to]: [Point, Point]): number => Math.hypot(to.x - from.x, to.y - from.y);

    expect(near.ticks).toHaveLength(2);
    expect(near.ticks!.map((tick) => tick[0].x)).toEqual([12, 88]);
    expect(lengthOf(near.ticks![0]!)).toBeCloseTo(LINE_DECORATION_PIXELS.tickLength);
    expect(lengthOf(far.ticks![0]!)).toBeCloseTo(2 * LINE_DECORATION_PIXELS.tickLength);
    expect(near).not.toHaveProperty("rails");
  });

  it("crosses the drawn part of a line attached to a room", () => {
    const object = line("l", 0, 0, [{ dx: 0, dy: 0 }, { object: "r" }], { z: 2 });
    const crossed = { ...object, props: { ...object.props, decorations: ["crossed" as const] } };
    const item = layout(objectsOf(room("r", 200, -50, 100, 100), crossed), textMeasure, 1)[1] as LineItem;
    const drawn = item.path.at(-1)!.x;

    expect(drawn).toBeCloseTo(200);
    expect(item.ticks![1]![0].x).toBeCloseTo(0.88 * drawn);
  });

  it("labels at the middle of the path", () => {
    const item = only<LineItem>(layout(objectsOf(line("l", 0, 0, [{ dx: 0, dy: 0 }, { dx: 100, dy: 0 }], { props: { weight: "fine", dash: "solid", color: "#000", label: "Rope", points: [{ dx: 0, dy: 0 }, { dx: 100, dy: 0 }] } })), textMeasure));

    expect(item.label).toMatchObject({ text: "Rope", x: 50, y: 0, size: ROOM_LABEL_SIZE, width: textMeasure("Rope", ROOM_LABEL_SIZE) });
  });
});

describe("layout of notes", () => {
  const textOf = (text: string, extra: object = {}, wrap = true) => note("n", 0, 0, { props: { text, color: "#fff", size: 10 * PX_PER_UNIT, wrap }, ...extra });

  it("wraps after the last space that fits, keeping it", () => {
    const item = only<NoteItem>(layout(objectsOf(textOf("aaaa bbbb cccc", { w: 52 + 2 * NOTE_PADDING, h: 100 })), textMeasure));

    expect(item.textWidth).toBeCloseTo(52);
    expect(item.lines.map((entry) => entry.text)).toEqual(["aaaa bbbb ", "cccc"]);
    expect(item.lines[0]?.width).toBe(50);
    expect(item.lines[0]?.height).toBe(12.5);
    expect(item.clipped).toBe(false);
  });

  it("keeps a long line whole when wrap is off, and clips it", () => {
    const item = only<NoteItem>(layout(objectsOf(textOf("aaaa bbbb cccc", { w: 52 + 2 * NOTE_PADDING, h: 100 }, false)), textMeasure));

    expect(item.lines.map((entry) => entry.text)).toEqual(["aaaa bbbb cccc"]);
    expect(item.clipped).toBe(true);
  });

  it("counts a heading's larger height toward clipping", () => {
    const fits = only<NoteItem>(layout(objectsOf(textOf("ab\ncd", { w: 100, h: 2 * NOTE_PADDING + 25 })), textMeasure));
    const heading = only<NoteItem>(layout(objectsOf(textOf("# ab\ncd", { w: 100, h: 2 * NOTE_PADDING + 25 })), textMeasure));

    expect(fits.clipped).toBe(false);
    expect(heading.clipped).toBe(true);
  });

  it("keeps paragraphs apart", () => {
    const item = only<NoteItem>(layout(objectsOf(textOf("ab\n\ncd", { w: 200, h: 200 })), textMeasure));

    expect(item.lines.map((entry) => entry.text)).toEqual(["ab", "", "cd"]);
  });

  it("breaks a word wider than the note", () => {
    const item = only<NoteItem>(layout(objectsOf(textOf("abcdefghijklmnop", { w: 32 + 2 * NOTE_PADDING, h: 200 })), textMeasure));

    expect(item.lines.length).toBeGreaterThan(1);
    expect(item.lines.map((entry) => entry.text).join("")).toBe("abcdefghijklmnop");
    expect(item.clipped).toBe(false);
  });

  it("clips when the lines overflow the height", () => {
    const item = only<NoteItem>(layout(objectsOf(textOf("a b c d e f", { w: 12 + 2 * NOTE_PADDING, h: 22 + 2 * NOTE_PADDING })), textMeasure));

    expect(item.clipped).toBe(true);
    expect(item.textHeight).toBeCloseTo(22);
    expect(item.lineHeight).toBe(12.5);
  });

  it("keeps a line of spaces", () => {
    const item = only<NoteItem>(layout(objectsOf(textOf("  ")), textMeasure));

    expect(item.lines.map((entry) => entry.text)).toEqual(["  "]);
  });

  it("has no lines for empty text and defaults the size", () => {
    const item = only<NoteItem>(layout(objectsOf(note("n", 0, 0, { props: { text: "", color: "#fff", size: 0, wrap: true } })), textMeasure));

    expect(item.lines).toEqual([]);
    expect(item.size).toBe(fontSize(14));
    expect(item.clipped).toBe(false);
  });
});

describe("note text laid out at a width", () => {
  const textOf = (text: string, wrap: boolean) => note("n", 0, 0, { w: 20, h: 20, props: { text, color: "#fff", size: 10 * PX_PER_UNIT, wrap } });

  it("wraps at the given width, not the note's, so nothing is clipped away", () => {
    const text = noteText(textOf("aaaa bbbb cccc", true), 30, textMeasure);

    expect(text.lines.map((entry) => entry.text)).toEqual(["aaaa ", "bbbb ", "cccc"]);
    expect(text.size).toBe(10);
    expect(text.advance).toBe(5);
    expect(text.headingAdvance).toEqual({ 1: 7.5, 2: 6 });
  });

  it("keeps each line whole when wrap is off, whatever the width", () => {
    const text = noteText(textOf("aaaa bbbb cccc\ndd", false), 10, textMeasure);

    expect(text.lines.map((entry) => entry.text)).toEqual(["aaaa bbbb cccc", "dd"]);
  });
});

describe("layout of a frame's scale legend", () => {
  const METRES = { amount: 1.5, unit: "m" };
  const crypt = (w: number, h: number) => frame("f", 20, 20, w, h, {}, { square_scale: METRES, hex_scale: { amount: 6, unit: "mi" } });

  it("lists the scales a frame sets inside its lower-right corner, a fixed size on screen", () => {
    const item = only<FrameItem>(layout(objectsOf(crypt(400, 200)), textMeasure, PX_PER_UNIT));
    const entry = (text: string) => 10 + 4 + textMeasure(text, 11);
    const width = entry("1.5 m") + entry("6 mi") + 20;

    expect(item.legend).toEqual([{ cell: "square", text: "1.5 m" }, { cell: "hex", text: "6 mi" }]);
    expect(item.legendBox).toMatchObject({ width: width / PX_PER_UNIT, height: 21 / PX_PER_UNIT, size: 11 / PX_PER_UNIT });
    expect(item.legendBox?.x).toBeCloseTo(420 - (6 + width) / PX_PER_UNIT);
    expect(item.legendBox?.y).toBeCloseTo(220 - 27 / PX_PER_UNIT);
    expect(item.legendBox?.starts[0]).toBeCloseTo(item.legendBox!.x + 5 / PX_PER_UNIT);
    expect(item.legendBox?.starts[1]).toBeCloseTo(item.legendBox!.x + (15 + entry("1.5 m")) / PX_PER_UNIT);
  });

  it("draws none on a frame that sets no scale", () => {
    const item = only<FrameItem>(layout(objectsOf(frame("f", 0, 0, 400, 200)), textMeasure));

    expect(item).not.toHaveProperty("legend");
    expect(item).not.toHaveProperty("legendBox");
  });

  it("draws none zoomed out below half", () => {
    expect(only<FrameItem>(layout(objectsOf(crypt(800, 400)), textMeasure, PX_PER_UNIT * 0.5)).legend).toBeDefined();
    expect(only<FrameItem>(layout(objectsOf(crypt(800, 400)), textMeasure, PX_PER_UNIT * 0.49))).not.toHaveProperty("legend");
  });

  it("draws none on a frame less than two and a half legends wide or three tall on screen", () => {
    const width = 10 + 4 + textMeasure("1.5 m", 11) + 10;
    const lone = (w: number, h: number) => frame("f", 0, 0, w, h, {}, { square_scale: METRES });
    const shown = (w: number, h: number) => only<FrameItem>(layout(objectsOf(lone(w, h)), textMeasure, PX_PER_UNIT)).legend !== undefined;

    expect(shown((width * 2.5) / PX_PER_UNIT, 63 / PX_PER_UNIT)).toBe(true);
    expect(shown((width * 2.5 - 1) / PX_PER_UNIT, 63 / PX_PER_UNIT)).toBe(false);
    expect(shown((width * 2.5) / PX_PER_UNIT, 62 / PX_PER_UNIT)).toBe(false);
  });
});

describe("layout of images", () => {
  function image(extra: Partial<ImageObject> = {}, label = ""): ImageObject {
    return { id: "i", kind: "image", parent: "", x: 0, y: 0, w: 40, h: 20, rot: 0, z: 1, props: { file: "a.png", natural_w: 40, natural_h: 20, label }, ...extra };
  }

  it("carries only the box when unlabelled", () => {
    const item = only<RenderItem>(layout(objectsOf(image()), textMeasure));

    expect(Object.keys(item).sort()).toEqual(["center", "corners", "id", "kind"]);
    expect(item.center).toEqual({ x: 20, y: 10 });
  });

  it("puts the label centered just below the box", () => {
    const item = only<ImageItem>(layout(objectsOf(image({}, "Cellar")), textMeasure));

    expect(item.label).toMatchObject({ text: "Cellar", x: 20 });
    expect(item.label!.y).toBeGreaterThan(20);
    expect(item.label!.y).toBeLessThan(20 + item.label!.size * 1.5);
  });

  it("puts a rotated image's label below its rotated corners, unrotated", () => {
    const item = only<ImageItem>(layout(objectsOf(image({ rot: 90 }, "Cellar")), textMeasure));
    const bottom = Math.max(...item.corners.map((corner) => corner.y));

    expect(bottom).toBeCloseTo(30);
    expect(item.label!.x).toBeCloseTo(20);
    expect(item.label!.y).toBeGreaterThan(bottom);
  });

  it("moves the label by its offset", () => {
    const plain = only<ImageItem>(layout(objectsOf(image({}, "Cellar")), textMeasure));
    const offset = only<ImageItem>(layout(objectsOf({ ...image({}, "Cellar"), props: { file: "a.png", natural_w: 40, natural_h: 20, label: "Cellar", label_at: { dx: 5, dy: -3 } } }), textMeasure));

    expect(offset.label!.x).toBeCloseTo(plain.label!.x + 5);
    expect(offset.label!.y).toBeCloseTo(plain.label!.y - 3);
  });
});

describe("layout of a drop-point marker", () => {
  const marker = (label = ""): ImageObject => ({ id: "i", kind: "image", parent: "", x: 100, y: 60, w: 0, h: 0, rot: 0, z: 1, props: { file: "", natural_w: 0, natural_h: 0, label } });
  const looks =
    (look: MarkerLook): MarkerLooks =>
    (id) =>
      id === "i" ? look : undefined;

  it("hangs a drop's square from its top-left corner at the point, a fixed size on screen", () => {
    const item = only<ImageItem>(layout(objectsOf(marker()), textMeasure, PX_PER_UNIT * 2, looks({ placement: "drop", pulsing: true })));
    const side = IMAGE_MARKER_SIZE / (PX_PER_UNIT * 2);

    expect(item.corners).toEqual([
      { x: 100, y: 60 },
      { x: 100 + side, y: 60 },
      { x: 100 + side, y: 60 + side },
      { x: 100, y: 60 + side },
    ]);
    expect(item.marker).toEqual({ x: 100, y: 60, pulsing: true });
  });

  it("centres a paste's square on the point", () => {
    const item = only<ImageItem>(layout(objectsOf(marker()), textMeasure, PX_PER_UNIT, looks({ placement: "paste", pulsing: false })));

    expect(item.center).toEqual({ x: 100, y: 60 });
    expect(item.marker).toEqual({ x: 100, y: 60, pulsing: false });
  });

  it("puts its label below the square", () => {
    const item = only<ImageItem>(layout(objectsOf(marker("Crypt map")), textMeasure, PX_PER_UNIT, looks({ placement: "drop", pulsing: false })));

    expect(item.label).toMatchObject({ text: "Crypt map", x: item.center.x });
    expect(item.label!.y).toBeGreaterThan(item.corners[2].y);
  });

  it("is told apart from a still one in the render list", () => {
    const objects = objectsOf(marker());

    expect(pulsingMarkerIn(layout(objects, textMeasure, PX_PER_UNIT, looks({ placement: "drop", pulsing: true })))).toBe(true);
    expect(pulsingMarkerIn(layout(objects, textMeasure, PX_PER_UNIT, looks({ placement: "drop", pulsing: false })))).toBe(false);
    expect(pulsingMarkerIn(layout(objects, textMeasure))).toBe(false);
  });
});
