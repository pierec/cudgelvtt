import { describe, expect, it } from "vitest";

import { MAX_POLYGON_POINTS, edgeMiddles } from "../src/domain/geometry";
import { MAX_LINE_BENDS } from "../src/domain/lines";
import type { BoardObject, Vertex } from "../src/domain/wire";
import { handlesOf } from "../src/render/handles";
import type { HandleRole } from "../src/render/handles";
import { layout } from "../src/render/layout";
import type { LineItem, OutlinedItem, RenderItem } from "../src/render/layout";
import { line, note, objectsOf, poi, point, room } from "./domain-fixtures";

const textMeasure = (text: string, size: number): number => text.length * size * 0.5;

function handlesOfOne(object: BoardObject): { item: RenderItem; roles: HandleRole[]; handles: ReturnType<typeof handlesOf> } {
  const [item] = layout(objectsOf(object), textMeasure);
  const handles = handlesOf(item!, object);

  return { item: item!, roles: handles.map((handle) => handle.role), handles };
}

function ngon(count: number): Vertex[] {
  return Array.from({ length: count }, (_, index) => {
    const angle = (2 * Math.PI * index) / count;
    return { x: 0.5 + 0.5 * Math.cos(angle), y: 0.5 + 0.5 * Math.sin(angle) };
  });
}

describe("handles of a box", () => {
  it("offers a corner handle at each corner of a rect room", () => {
    const { item, handles } = handlesOfOne(room("r", 10, 20, 100, 50));

    expect(handles).toEqual(item.corners.map((at, index) => ({ at, role: "corner", index })));
  });

  it("offers corner handles on a turned note", () => {
    const { item, roles, handles } = handlesOfOne(note("n", 0, 0, { rot: 30 }));

    expect(roles).toEqual(["corner", "corner", "corner", "corner"]);
    expect(handles.map((handle) => handle.at)).toEqual(item.corners);
  });

  it("offers none on a point POI", () => {
    expect(handlesOfOne(point("p", 10, 10)).handles).toEqual([]);
  });

  it("offers none without the object", () => {
    const [item] = layout(objectsOf(room("r", 0, 0, 10, 10)), textMeasure);

    expect(handlesOf(item!, undefined)).toEqual([]);
  });

  it("offers none on a drop-point marker", () => {
    const marker: BoardObject = { id: "i", kind: "image", parent: "", x: 0, y: 0, w: 0, h: 0, rot: 0, z: 1, props: { file: "", natural_w: 0, natural_h: 0, label: "" } };
    const [item] = layout(objectsOf(marker), textMeasure, undefined, () => ({ placement: "drop", pulsing: false }));

    expect(handlesOf(item!, marker)).toEqual([]);
  });
});

describe("handles of a polygon", () => {
  it("offers a vertex handle at each vertex, then an edge handle mid-edge", () => {
    const { item, handles } = handlesOfOne(room("p", 0, 0, 100, 100, {}, { shape: "poly", points: [{ x: 0.5, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] }));
    const outline = (item as OutlinedItem).outline;

    expect(handles).toEqual([
      ...outline.map((at, index) => ({ at, role: "vertex", index })),
      ...edgeMiddles(outline).map((at, index) => ({ at, role: "edge", index })),
    ]);
  });

  it("offers no edge handles once the polygon has as many vertices as it may", () => {
    const { roles } = handlesOfOne(poi("p", 0, 0, { w: 200, h: 200 }, { shape: "poly", points: ngon(MAX_POLYGON_POINTS) }));

    expect(roles).toEqual(Array(MAX_POLYGON_POINTS).fill("vertex"));
  });

  it("offers edge handles one vertex short of the most", () => {
    const { roles } = handlesOfOne(poi("p", 0, 0, { w: 200, h: 200 }, { shape: "poly", points: ngon(MAX_POLYGON_POINTS - 1) }));

    expect(roles.filter((role) => role === "edge")).toHaveLength(MAX_POLYGON_POINTS - 1);
  });

  it("offers none on a turned polygon", () => {
    expect(handlesOfOne(room("p", 0, 0, 100, 100, { rot: 45 }, { shape: "poly", points: ngon(5) })).handles).toEqual([]);
  });
});

describe("handles of a line", () => {
  it("offers its ends, its bends and a span handle mid-span", () => {
    const { item, handles } = handlesOfOne(line("l", 0, 0, [{ dx: 0, dy: 0 }, { dx: 200, dy: 0 }], {}, [{ dx: 100, dy: 50 }]));
    const { ends, bends, middles } = item as LineItem;

    expect(handles).toEqual([
      ...ends.map((at, index) => ({ at, role: "end", index })),
      ...bends.map((at, index) => ({ at, role: "bend", index })),
      ...middles.map((at, index) => ({ at, role: "span", index })),
    ]);
  });

  it("offers no span handles once the line has as many bends as it may", () => {
    const bends = Array.from({ length: MAX_LINE_BENDS }, (_, index) => ({ dx: 10 * (index + 1), dy: index % 2 === 0 ? 20 : -20 }));
    const { roles } = handlesOfOne(line("l", 0, 0, [{ dx: 0, dy: 0 }, { dx: 10 * (MAX_LINE_BENDS + 1), dy: 0 }], {}, bends));

    expect(roles).toEqual(["end", "end", ...Array(MAX_LINE_BENDS).fill("bend")]);
  });
});
