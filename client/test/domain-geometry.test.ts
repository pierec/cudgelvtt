import { describe, expect, it } from "vitest";

import {
  aspectResizePatch,
  dragPosition,
  dropParent,
  dropPatch,
  edgeMiddles,
  fittedPolygon,
  gridPoint,
  gridResizePatch,
  labelAnchor,
  labelContains,
  offsetLabel,
  outlineContains,
  outlineCrossings,
  outlineDistance,
  outlinePolygon,
  pathLength,
  pointAlong,
  polygonVertices,
  positionAt,
  presetPoints,
  reshapedPolygon,
  resizePatch,
  rotatedAround,
  snapPeriod,
  snappedCorner,
  wallSnap,
  worldAnchor,
  worldOutline,
  POINT_ICON_DOT_RATIO,
} from "../src/domain/geometry";
import { newPoi, newImage } from "../src/domain/model";
import { PX_PER_UNIT, createView, panBy, resetZoom, screenToWorld, worldToScreen, zoomAt, zoomByFactor } from "../src/domain/view";
import { line, poi, note, objectsOf, point, room } from "./domain-fixtures";

const NO_SMALLER = { w: 1, h: 1 };

function close(actual: { x: number; y: number }, expected: { x: number; y: number }): void {
  expect(actual.x).toBeCloseTo(expected.x, 9);
  expect(actual.y).toBeCloseTo(expected.y, 9);
}

describe("grid", () => {
  it("snaps to the nearest intersection, or not at all without a period", () => {
    expect(gridPoint({ x: 14, y: 16 }, 10)).toEqual({ x: 10, y: 20 });
    expect(gridPoint({ x: 14, y: 16 }, 0)).toEqual({ x: 14, y: 16 });
  });
});

describe("resize", () => {
  it("drags the bottom-right corner, keeping the top-left", () => {
    expect(resizePatch({ x: 0, y: 0, w: 100, h: 50, rot: 0 }, 2, { x: 10, y: 20 }, NO_SMALLER)).toEqual({ x: 0, y: 0, w: 110, h: 70 });
  });

  it("drags the top-left corner, keeping the bottom-right", () => {
    expect(resizePatch({ x: 0, y: 0, w: 100, h: 50, rot: 0 }, 0, { x: 10, y: 20 }, NO_SMALLER)).toEqual({ x: 10, y: 20, w: 90, h: 30 });
  });

  it("stops each side at the smallest size", () => {
    expect(resizePatch({ x: 0, y: 0, w: 100, h: 50, rot: 0 }, 2, { x: -500, y: -500 }, { w: 8, h: 8 })).toEqual({ x: 0, y: 0, w: 8, h: 8 });
  });

  it("resizes a quarter-turned object along its own edges", () => {
    const patch = resizePatch({ x: 0, y: 0, w: 100, h: 50, rot: 90 }, 2, { x: 0, y: 10 }, NO_SMALLER);

    expect(patch).toEqual({ x: -5, y: 5, w: 110, h: 50 });
  });

  it("snaps an upright corner to the grid, assigning the edge", () => {
    expect(gridResizePatch({ x: 0, y: 0, w: 100, h: 50, rot: 0 }, 2, { x: 100, y: 50 }, { x: 123, y: 77 }, NO_SMALLER, 10, { x: 0, y: 0 })).toEqual({ x: 0, y: 0, w: 120, h: 80 });
  });

  it("keeps an upright edge that snaps back where it was", () => {
    const object = { x: 0.5, y: 0, w: 99.5, h: 50, rot: 0 };

    expect(gridResizePatch(object, 0, { x: 0.5, y: 0 }, { x: 2, y: 1 }, NO_SMALLER, 10, { x: 0, y: 0 })).toEqual({ x: 0, y: 0, w: 100, h: 50 });
  });

  it("never collapses an object on a grid coarser than it", () => {
    expect(gridResizePatch({ x: 0, y: 0, w: 10, h: 10, rot: 0 }, 2, { x: 10, y: 10 }, { x: 1, y: 1 }, NO_SMALLER, 50, { x: 0, y: 0 })).toEqual({ x: 0, y: 0, w: 50, h: 50 });
  });

  it("snaps a rotated corner to the nearest fitting intersection", () => {
    const object = { x: 0, y: 0, w: 100, h: 50, rot: 30 };
    const outline = worldOutline({ ...note("n", 0, 0), ...object }, new Map());
    const at = "polygon" in outline ? outline.polygon[2]! : { x: 0, y: 0 };
    const patch = gridResizePatch(object, 2, at, { x: at.x + 13, y: at.y + 4 }, NO_SMALLER, 10, { x: 0, y: 0 });
    const corner = worldOutline({ ...note("n", 0, 0), ...object, ...patch }, new Map());

    expect("polygon" in corner).toBe(true);
    if ("polygon" in corner) {
      const moved = corner.polygon[2]!;
      expect(moved.x / 10).toBeCloseTo(Math.round(moved.x / 10), 9);
      expect(moved.y / 10).toBeCloseTo(Math.round(moved.y / 10), 9);
    }
  });
});

describe("anchors and outlines", () => {
  it("anchors a child against its room", () => {
    const objects = objectsOf(room("r", 100, 50, 200, 200));

    expect(worldAnchor({ parent: "r", x: 5, y: 6 }, objects)).toEqual({ x: 105, y: 56 });
    expect(worldAnchor({ parent: "gone", x: 5, y: 6 }, objects)).toEqual({ x: 5, y: 6 });
  });

  it("rotates clockwise on screen around a center", () => {
    close(rotatedAround({ x: 0, y: 0 }, { x: 10, y: 0 }, 90), { x: 0, y: 10 });
    expect(rotatedAround({ x: 0, y: 0 }, { x: 10, y: 0 }, 0)).toEqual({ x: 10, y: 0 });
  });

  it("outlines each preset shape, and none for an ellipse", () => {
    expect(outlinePolygon("rect", 10, 20)).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 20 }, { x: 0, y: 20 }]);
    expect(outlinePolygon("ellipse", 10, 20)).toBeNull();
    expect(outlinePolygon("poly", 10, 20, [{ x: 0.5, y: 0.5 }])).toEqual([{ x: 5, y: 10 }]);
  });

  it("traces a rect's corners and an ellipse's 16 vertices clockwise from the top", () => {
    expect(presetPoints("rect")).toEqual([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]);

    const ellipse = presetPoints("ellipse");

    expect(ellipse).toHaveLength(16);
    close(ellipse[0]!, { x: 0.5, y: 0 });
    close(ellipse[4]!, { x: 1, y: 0.5 });
    close(ellipse[8]!, { x: 0.5, y: 1 });
    close(ellipse[12]!, { x: 0, y: 0.5 });
  });

  it("gives an ellipse radii and a box-shaped kind its box", () => {
    expect(worldOutline(room("r", 0, 0, 40, 20, {}, { shape: "ellipse" }), new Map())).toEqual({ center: { x: 20, y: 10 }, rot: 0, radii: { x: 20, y: 10 } });
    expect(worldOutline(poi("p", 0, 0, { w: 40, h: 20 }, { shape: "ellipse" }), new Map())).toEqual({ center: { x: 20, y: 10 }, rot: 0, radii: { x: 20, y: 10 } });
    expect(worldOutline(note("n", 0, 0), new Map())).toMatchObject({ polygon: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }, { x: 0, y: 60 }] });
  });

  it("outlines a point POI by its dot, or by the larger circle around its icon", () => {
    const well = point("w", 10, 20);

    expect(worldOutline(well, new Map(), 2)).toEqual({ center: { x: 10, y: 20 }, rot: 0, radii: { x: 2, y: 2 } });
    expect(worldOutline({ ...well, props: { ...well.props, icon: "star" } }, new Map(), 2)).toEqual({ center: { x: 10, y: 20 }, rot: 0, radii: { x: 2 * POINT_ICON_DOT_RATIO, y: 2 * POINT_ICON_DOT_RATIO } });
    expect(POINT_ICON_DOT_RATIO).toBeGreaterThan(1);
  });

  it("contains its boundary and its inside, not its outside", () => {
    const outline = worldOutline(room("r", 0, 0, 100, 100, {}, { shape: "poly", points: [{ x: 0.5, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] }), new Map());

    expect(outlineContains(outline, { x: 50, y: 50 })).toBe(true);
    expect(outlineContains(outline, { x: 50, y: 0 })).toBe(true);
    expect(outlineContains(outline, { x: 5, y: 5 })).toBe(false);

    const ellipse = worldOutline(room("e", 0, 0, 100, 50, {}, { shape: "ellipse" }), new Map());
    expect(outlineContains(ellipse, { x: 100, y: 25 })).toBe(true);
    expect(outlineContains(ellipse, { x: 99, y: 2 })).toBe(false);
  });

  it("measures the distance to an outline from inside or out", () => {
    const outline = worldOutline(room("r", 0, 0, 100, 100), new Map());

    expect(outlineDistance(outline, { x: 50, y: 10 })).toBe(10);
    expect(outlineDistance(outline, { x: 50, y: -7 })).toBe(7);
    expect(outlineDistance(worldOutline(room("e", 0, 0, 100, 100, {}, { shape: "ellipse" }), new Map()), { x: 50, y: 30 })).toBeCloseTo(30, 6);
  });

  it("finds a segment's crossings in ascending order", () => {
    const outline = worldOutline(room("r", 0, 0, 100, 100), new Map());

    expect(outlineCrossings(outline, { x: -50, y: 50 }, { x: 150, y: 50 })).toEqual([0.25, 0.75]);
    expect(outlineCrossings(worldOutline(room("e", 0, 0, 100, 100, {}, { shape: "ellipse" }), new Map()), { x: -50, y: 50 }, { x: 150, y: 50 })).toEqual([0.25, 0.75]);
  });

  it("places a label at the centroid, or the center when the centroid falls outside", () => {
    const triangle = worldOutline(room("r", 0, 0, 90, 90, {}, { shape: "poly", points: [{ x: 0.5, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] }), new Map());
    close(labelAnchor(triangle, { x: 45, y: 45 }), { x: 45, y: 60 });

    const ellipse = worldOutline(room("e", 0, 0, 90, 90, {}, { shape: "ellipse" }), new Map());
    expect(labelAnchor(ellipse, { x: 45, y: 45 })).toEqual({ x: 45, y: 45 });

    const vee = worldOutline(room("v", 0, 0, 100, 100, {}, { shape: "poly", points: [{ x: 0, y: 0 }, { x: 0.5, y: 0.9 }, { x: 1, y: 0 }, { x: 0.5, y: 1 }] }), new Map());
    expect(labelAnchor(vee, { x: 50, y: 50 })).toEqual({ x: 50, y: 50 });
  });

  it("moves a label by its offset and hits it within its box", () => {
    expect(offsetLabel({ label_at: { dx: 3, dy: -4 } }, { x: 10, y: 10 })).toEqual({ x: 13, y: 6 });
    expect(offsetLabel({}, { x: 10, y: 10 })).toEqual({ x: 10, y: 10 });
    expect(labelContains({ x: 0, y: 0, width: 20, height: 10 }, { x: 10, y: 5 })).toBe(true);
    expect(labelContains({ x: 0, y: 0, width: 20, height: 10 }, { x: 10.1, y: 0 })).toBe(false);
  });
});

describe("dropping into rooms", () => {
  const big = room("big", 0, 0, 200, 200, { z: 1 });
  const small = room("small", 50, 50, 100, 100, { z: 2 });

  it("picks the smallest room containing the center", () => {
    const objects = objectsOf(big, small);

    expect(dropParent(note("n", 0, 0, { w: 10, h: 10 }), { x: 90, y: 90 }, objects)?.id).toBe("small");
    expect(dropParent(note("n", 0, 0, { w: 10, h: 10 }), { x: 10, y: 10 }, objects)?.id).toBe("big");
    expect(dropParent(note("n", 0, 0, { w: 10, h: 10 }), { x: 500, y: 500 }, objects)).toBeNull();
  });

  it("picks the topmost of equal rooms", () => {
    const objects = objectsOf(room("a", 0, 0, 100, 100, { z: 3 }), room("b", 0, 0, 100, 100, { z: 2 }));

    expect(dropParent(note("n", 0, 0, { w: 10, h: 10 }), { x: 10, y: 10 }, objects)?.id).toBe("a");
  });

  it("gives rooms no parent", () => {
    expect(dropParent(room("r", 0, 0, 10, 10), { x: 60, y: 60 }, objectsOf(big))).toBeNull();
  });

  it("puts a line in the smallest room holding both its ends, whatever its bends", () => {
    const objects = objectsOf(big, small, note("n", 10, 10, { parent: "small", w: 20, h: 20 }));
    const bent = line("l", 0, 0, [{ object: "n" }, { dx: 30, dy: 30 }], {}, [{ dx: 500, dy: 500 }]);

    expect(dropParent(bent, { x: 60, y: 60 }, objects)?.id).toBe("small");
    expect(dropParent(bent, { x: 160, y: 160 }, objects)?.id).toBe("big");
    expect(dropParent(bent, { x: 300, y: 300 }, objects)).toBeNull();
  });

  it("reparents a dropped object against its new room", () => {
    const objects = objectsOf(big, small);

    expect(dropPatch(note("n", 0, 0, { w: 10, h: 10 }), { x: 90, y: 90 }, objects)).toEqual({ parent: "small", x: 40, y: 40 });
  });

  it("only moves an object that stays in its room", () => {
    const objects = objectsOf(big, small);
    const child = note("n", 10, 10, { parent: "small", w: 10, h: 10 });

    expect(dropPatch(child, { x: 70, y: 75 }, objects)).toEqual({ x: 20, y: 25 });
  });

  it("snaps a drop to the grid", () => {
    const objects = objectsOf(big);

    expect(dropPatch(note("n", 0, 0, { w: 10, h: 10, parent: "big" }), { x: 33, y: 47 }, objects, 10)).toEqual({ x: 30, y: 50 });
    expect(dropPatch(note("n", 0, 0, { w: 10, h: 10 }), { x: 33, y: 47 }, objects, 10)).toEqual({ parent: "big", x: 30, y: 50 });
  });

  it("snaps a position to the intersection, against the parent's anchor", () => {
    const objects = objectsOf(room("offset", 0.5, 0, 200, 200));
    const child = note("n", 9.5, 0.5, { w: 10, h: 10, parent: "offset" });

    expect(positionAt(child, { x: 12, y: 23 }, objects, 10)).toEqual({ x: 9.5, y: 20 });
  });

  it("snaps the center of a rect or ellipse POI or image smaller than a grid period, per axis", () => {
    const gate = poi("p", 0, 0, { w: 10, h: 10 });
    const pool = poi("p", 0, 0, { w: 10, h: 10 }, { shape: "ellipse" });
    const bench = poi("p", 0, 0, { w: 10, h: 30 });
    const token = newImage("i", 0, 0, { file: "f", natural_w: 10, natural_h: 10 });

    expect(snappedCorner(gate, { x: 128, y: 122 }, 20)).toEqual({ x: 125, y: 125 });
    expect(snappedCorner(pool, { x: 128, y: 122 }, 20)).toEqual({ x: 125, y: 125 });
    expect(snappedCorner(bench, { x: 128, y: 132 }, 20)).toEqual({ x: 125, y: 130 });
    expect(snappedCorner({ ...token, w: 10, h: 10 }, { x: 103, y: 104 }, 20)).toEqual({ x: 105, y: 105 });
  });

  it("snaps the corner of larger objects, polygon POIs, and anything without a grid", () => {
    const dais = poi("p", 0, 0, { w: 30, h: 30 });
    const spire = { ...poi("p", 0, 0, { w: 10, h: 10 }), props: { ...poi("p", 0, 0).props, shape: "poly" } } as typeof dais;

    expect(snappedCorner(dais, { x: 128, y: 132 }, 20)).toEqual({ x: 130, y: 130 });
    expect(snappedCorner(spire, { x: 128, y: 122 }, 20)).toEqual({ x: 130, y: 120 });
    expect(snappedCorner(note("n", 0, 0, { w: 10, h: 10 }), { x: 128, y: 122 }, 20)).toEqual({ x: 120, y: 120 });
    expect(snappedCorner(poi("p", 0, 0, { w: 10, h: 10 }), { x: 128, y: 122 }, 0)).toEqual({ x: 128, y: 122 });
  });

  it("moves an image dropped from outside into the room it lands in", () => {
    const image = newImage("i", 60, 60, { file: "f", natural_w: 10, natural_h: 10 });

    expect(dropPatch(image, { x: 60, y: 60 }, objectsOf(big, small))).toEqual({ parent: "small", x: 10, y: 10 });
  });
});

describe("moving lines", () => {
  it("snaps a line with a Free end, carrying its bends", () => {
    const loose = line("l", 0, 0, [{ dx: 100, dy: 100 }, { dx: 300, dy: 100 }], {}, [{ dx: 200, dy: 160 }]);

    expect(dropPatch(loose, { x: 47, y: 53 }, new Map(), 25)).toEqual({ x: 50, y: 50 });
  });

  it("moves a line with no Free end by the pointer's travel, unsnapped", () => {
    const objects = objectsOf(note("a", 0, 0), note("b", 300, 0));
    const tied = line("l", 0, 0, [{ object: "a" }, { object: "b" }], {}, [{ dx: 220, dy: 200 }]);

    expect(dropPatch(tied, { x: 13, y: 47 }, objects, 25)).toEqual({ x: 13, y: 47 });
    expect(dragPosition(tied, { x: 13, y: 47 }, objects, 25)).toEqual({ x: 13, y: 47 });
  });
});

describe("walls", () => {
  const vault = room("vault", 0, 0, 100, 100);

  it("snaps a POI near a wall onto it and into that room", () => {
    const objects = objectsOf(vault);
    const snap = wallSnap({ x: 52, y: 103 }, objects, 10);

    expect(snap?.room.id).toBe("vault");
    expect(snap?.point).toEqual({ x: 50, y: 100 });

    const door = newPoi("d", { x: 52, y: 103 });
    expect(dropPatch(door, { x: door.x, y: door.y }, objects, 10)).toEqual({ parent: "vault", x: 47.5, y: 97.5 });
  });

  it("does not snap beyond reach or without a grid", () => {
    expect(wallSnap({ x: 50, y: 105 }, objectsOf(vault), 10)).toBeNull();
    expect(wallSnap({ x: 50, y: 100 }, objectsOf(vault), 0)).toBeNull();
  });

  it("previews a POI drag on the wall without leaving its parent", () => {
    const door = poi("d", 0, 0);

    expect(dragPosition(door, { x: 47, y: 97 }, objectsOf(vault), 10)).toEqual({ x: 45, y: 95 });
    expect(dragPosition(door, { x: 33, y: 41 }, objectsOf(vault), 10)).toEqual({ x: 35, y: 40 });
  });

  it("lands on the wall point nearest the nearest half-grid intersection", () => {
    expect(wallSnap({ x: 106, y: 147 }, objectsOf(room("hall", 103, 100, 100, 100)), 10)?.point).toEqual({ x: 103, y: 145 });
  });

  it("snaps a polygon POI to the half-grid, never to a wall", () => {
    const hall = room("hall", 103, 100, 100, 100);
    const spire = poi("s", 140, 140, {}, { shape: "poly", points: [{ x: 0.5, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] });

    expect(dropPatch(spire, { x: 101, y: 142 }, objectsOf(hall), 10)).toEqual({ parent: "hall", x: -3, y: 40 });
  });

  it("snaps a POI or an image to half the grid and anything else to the whole grid", () => {
    expect(snapPeriod("poi", 10)).toBe(5);
    expect(snapPeriod("image", 10)).toBe(5);
    expect(snapPeriod("room", 10)).toBe(10);
    expect(dragPosition(poi("g", 100, 100), { x: 153, y: 207 }, new Map(), 10)).toEqual({ x: 155, y: 205 });
  });

  it("outlines a point POI by its dot", () => {
    const well = point("w", 150, 150);

    expect(worldOutline(well, new Map(), 5)).toEqual({ center: { x: 150, y: 150 }, rot: 0, radii: { x: 5, y: 5 } });
    expect(worldOutline(well, new Map())).toEqual({ polygon: [{ x: 150, y: 150 }] });
  });

  it("prefers the room containing the center when two walls are as near", () => {
    const left = room("left", 0, 0, 100, 100, { z: 5 });
    const right = room("right", 100, 0, 100, 100, { z: 1 });

    expect(wallSnap({ x: 101, y: 50 }, objectsOf(left, right), 10)?.room.id).toBe("right");
  });
});

describe("polygons", () => {
  const triangle = poi("t", 10, 20, { w: 100, h: 50 }, { shape: "poly", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }] });

  it("places a polygon's vertices in the world", () => {
    expect(polygonVertices(triangle, new Map())).toEqual([{ x: 10, y: 20 }, { x: 110, y: 20 }, { x: 10, y: 70 }]);
  });

  it("finds the middle of each edge", () => {
    expect(edgeMiddles([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }])).toEqual([{ x: 5, y: 0 }, { x: 5, y: 5 }, { x: 0, y: 5 }]);
  });

  it("fits a box around vertices against a parent's anchor", () => {
    expect(fittedPolygon([{ x: 10, y: 10 }, { x: 20, y: 30 }, { x: 10, y: 30 }], { x: 5, y: 5 })).toEqual({
      x: 5,
      y: 5,
      w: 10,
      h: 20,
      points: [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }],
    });
    expect(fittedPolygon([{ x: 0, y: 0 }, { x: 0, y: 10 }, { x: 0, y: 5 }])).toBeNull();
  });

  it("reshapes a polygon by refitting its box and keeping its other props", () => {
    const reshaped = reshapedPolygon(triangle, [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 0, y: 100 }], new Map());

    expect(reshaped).toEqual({ x: 0, y: 0, w: 200, h: 100, props: { ...triangle.props, points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }] } });
  });

  it("reshapes a child polygon against its room", () => {
    const child = { ...triangle, parent: "r" };

    expect(reshapedPolygon(child, [{ x: 100, y: 100 }, { x: 110, y: 100 }, { x: 100, y: 110 }], objectsOf(room("r", 50, 50, 300, 300)))).toMatchObject({ x: 50, y: 50, w: 10, h: 10 });
  });
});

describe("paths", () => {
  const path = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }];

  it("measures and walks a path", () => {
    expect(pathLength(path)).toBe(20);
    expect(pointAlong(path, 15)).toEqual({ x: 10, y: 5 });
    expect(pointAlong(path, 99)).toEqual({ x: 10, y: 10 });
    expect(pointAlong([{ x: 3, y: 4 }], 5)).toEqual({ x: 3, y: 4 });
  });
});

describe("view", () => {
  it("maps between screen and world", () => {
    const view = { x: 10, y: 20, zoom: 2 };

    const screen = { x: 10 + 5 * 2 * PX_PER_UNIT, y: 20 + 5 * 2 * PX_PER_UNIT };

    expect(worldToScreen(view, 5, 5)).toEqual(screen);
    expect(screenToWorld(view, screen.x, screen.y)).toEqual({ x: 5, y: 5 });
  });

  it("zooms around a screen point, within bounds", () => {
    const view = createView();
    const before = screenToWorld(view, 100, 100);

    zoomAt(view, 100, 100, -1000);
    close(screenToWorld(view, 100, 100), before);
    expect(view.zoom).toBeCloseTo(Math.E, 9);

    zoomAt(view, 0, 0, -100000);
    expect(view.zoom).toBe(8);
  });

  it("zooms by a reciprocal factor around a screen point, within bounds", () => {
    const view = createView();
    const before = screenToWorld(view, 100, 100);

    zoomByFactor(view, 100, 100, 1.25);
    close(screenToWorld(view, 100, 100), before);
    expect(view.zoom).toBeCloseTo(1.25, 9);

    zoomByFactor(view, 100, 100, 1 / 1.25);
    close(screenToWorld(view, 100, 100), before);
    expect(view.zoom).toBeCloseTo(1, 9);

    zoomByFactor(view, 100, 100, 100);
    expect(view.zoom).toBe(8);
    close(screenToWorld(view, 100, 100), before);

    zoomByFactor(view, 100, 100, 1 / 100);
    expect(view.zoom).toBe(0.1);
    close(screenToWorld(view, 100, 100), before);
  });

  it("resets to full zoom on whole pixels and pans", () => {
    const view = { x: 0.3, y: 0, zoom: 2 };

    resetZoom(view, 101, 101);
    expect(view).toEqual({ x: 51, y: 51, zoom: 1 });

    panBy(view, 4, -1);
    expect(view).toEqual({ x: 55, y: 50, zoom: 1 });
  });
});

describe("aspectResizePatch", () => {
  const file = { w: 300, h: 200 };
  const none = { w: 0, h: 0 };
  const origin = { x: 0, y: 0 };

  it("takes the larger proportional size that reaches the pointer", () => {
    expect(aspectResizePatch({ x: 100, y: 100, w: 300, h: 200, rot: 0 }, 2, { x: -150, y: 100 }, file, none, 0, origin)).toEqual({ x: 100, y: 100, w: 450, h: 300 });
    expect(aspectResizePatch({ x: 100, y: 100, w: 300, h: 200, rot: 0 }, 2, { x: 0, y: -50 }, file, none, 0, origin)).toEqual({ x: 100, y: 100, w: 300, h: 200 });
  });

  it("restores the ratio of a distorted image", () => {
    expect(aspectResizePatch({ x: 100, y: 100, w: 300, h: 300, rot: 0 }, 2, { x: 0, y: -50 }, file, none, 0, origin)).toEqual({ x: 100, y: 100, w: 375, h: 250 });
  });

  it("keeps the opposite corner fixed from the top-left", () => {
    expect(aspectResizePatch({ x: 100, y: 100, w: 300, h: 200, rot: 0 }, 0, { x: -150, y: 0 }, file, none, 0, origin)).toEqual({ x: -50, y: 0, w: 450, h: 300 });
  });

  it("snaps the moving edge of the longer side and follows the ratio", () => {
    expect(aspectResizePatch({ x: 100, y: 100, w: 400, h: 100, rot: 0 }, 2, { x: -223, y: -59 }, { w: 400, h: 100 }, none, 20, origin)).toEqual({ x: 100, y: 100, w: 180, h: 45 });
  });

  it("snaps the height of a tall file", () => {
    const patch = aspectResizePatch({ x: 0, y: 0, w: 100, h: 400, rot: 0 }, 2, { x: -50, y: -123 }, { w: 100, h: 400 }, none, 20, origin);
    expect(patch).toEqual({ x: 0, y: 0, w: 70, h: 280 });
  });

  it("snaps the width of a square file", () => {
    const patch = aspectResizePatch({ x: 0, y: 0, w: 100, h: 100, rot: 0 }, 2, { x: 33, y: 80 }, { w: 50, h: 50 }, none, 20, origin);
    expect(patch).toEqual({ x: 0, y: 0, w: 180, h: 180 });
  });

  it("resizes in its own frame when rotated", () => {
    const patch = aspectResizePatch({ x: 0, y: 0, w: 300, h: 200, rot: 90 }, 2, { x: -100, y: 150 }, file, none, 0, origin);
    expect(patch.w).toBeCloseTo(450);
    expect(patch.h).toBeCloseTo(300);
  });

  it("stops at one scale floor", () => {
    const patch = aspectResizePatch({ x: 0, y: 0, w: 300, h: 200, rot: 0 }, 2, { x: -900, y: -900 }, file, { w: 8, h: 8 }, 0, origin);
    expect(patch).toEqual({ x: 0, y: 0, w: 12, h: 8 });
  });

  it("keeps every corner of a snapped rotated image above the floor", () => {
    for (const rot of [90, 180, 270, 30]) {
      for (const corner of [0, 1, 2, 3] as const) {
        for (const drag of [{ x: 40, y: 30 }, { x: -900, y: -900 }, { x: 900, y: 900 }]) {
          const patch = aspectResizePatch({ x: 0, y: 0, w: 300, h: 200, rot }, corner, drag, file, { w: 8, h: 8 }, 20, origin);
          expect(patch.w).toBeGreaterThanOrEqual(12);
          expect(patch.h).toBeGreaterThanOrEqual(8);
          expect(patch.w / patch.h).toBeCloseTo(1.5);
        }
      }
    }
  });

  it("puts the moving edge of a quarter-turned image on a world grid line", () => {
    const patch = aspectResizePatch({ x: 100, y: 100, w: 300, h: 200, rot: 90 }, 2, { x: -30, y: 41 }, file, none, 20, origin);
    const center = { x: patch.x + patch.w / 2, y: patch.y + patch.h / 2 };
    const movingEdge = center.y + patch.w / 2;

    expect(patch.w).toBe(350);
    expect(movingEdge).toBe(400);
  });

  it("lands an upright edge exactly on the grid", () => {
    const patch = aspectResizePatch({ x: -3.7, y: 11.3, w: 300, h: 200, rot: 0 }, 0, { x: -423.456, y: 7 }, file, none, 25, { x: 0.1, y: 0 });

    expect(patch.x + 0.1).toBe(-425);
  });

  it("keeps the fixed sides of an on-grid upright image exact", () => {
    const object = { x: 450, y: 425, w: 300, h: 200, rot: 0 };

    for (const drag of [{ x: 53.3, y: 17.1 }, { x: 190.7, y: 211.9 }, { x: -41.3, y: 9.3 }]) {
      const patch = aspectResizePatch(object, 2, drag, file, none, 25, origin);

      expect(patch.x).toBe(450);
      expect(patch.y).toBe(425);
      expect(patch.w % 25).toBe(0);
    }
  });

  it("keeps the fixed sides exact from the top-right and bottom-left corners", () => {
    const object = { x: 450, y: 425, w: 300, h: 200, rot: 0 };
    const topRight = aspectResizePatch(object, 1, { x: 190.7, y: -211.9 }, file, none, 25, origin);
    const bottomLeft = aspectResizePatch(object, 3, { x: -190.7, y: 211.9 }, file, none, 25, origin);

    expect(topRight.x).toBe(450);
    expect(topRight.w % 25).toBe(0);
    expect(topRight.y + topRight.h).toBe(625);
    expect(bottomLeft.y).toBe(425);
    expect(bottomLeft.x + bottomLeft.w).toBe(750);
    expect(bottomLeft.x % 25).toBe(0);
  });
});
