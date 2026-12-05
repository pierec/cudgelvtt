import { describe, expect, it } from "vitest";

import {
  applyOpEvent,
  applyPresence,
  applySnapshot,
  applyToObjects,
  changedProps,
  createModel,
  createPreview,
  defaultColorOf,
  gesturePatch,
  isPolygon,
  isResizable,
  newBox,
  newClickedRoom,
  newPoi,
  placedSizeOf,
  shapePatch,
  withIcon,
  newImage,
  newNote,
  newPolygon,
  ownName,
  pendingPlacement,
  previewedObjects,
  reframed,
} from "../src/domain/model";
import { byZThenId, drawOrder } from "../src/domain/order";
import type { Snapshot } from "../src/domain/wire";
import { poi, line, note, objectsOf, opEvent, point, room } from "./domain-fixtures";

function snapshot(): Snapshot {
  return {
    client_id: "me",
    meta: { name: "The Sunken Vault", skull: false },
    seq: 4,
    objects: [room("r", 0, 0, 100, 100), note("n", 10, 10, { parent: "r", z: 2 })],
    peers: [{ client_id: "me", name: "Ada" }, { client_id: "other", name: "Bo" }],
  };
}

describe("applying events", () => {
  it("takes the whole board from a snapshot", () => {
    const model = createModel();
    applySnapshot(model, snapshot());

    expect(model.clientId).toBe("me");
    expect(model.seq).toBe(4);
    expect(model.meta).toEqual({ name: "The Sunken Vault", skull: false });
    expect([...model.objects.keys()]).toEqual(["r", "n"]);
    expect(ownName(model)).toBe("Ada");
  });

  it("replaces what an earlier snapshot held", () => {
    const model = createModel();
    applySnapshot(model, snapshot());
    applySnapshot(model, { ...snapshot(), seq: 9, objects: [], peers: [] });

    expect(model.objects.size).toBe(0);
    expect(model.seq).toBe(9);
    expect(ownName(model)).toBe("");
  });

  it("adds, updates and deletes objects from op events and takes their seq", () => {
    const model = createModel();
    applySnapshot(model, snapshot());

    applyOpEvent(model, opEvent(5, { op_id: "a", type: "add", object: note("m", 1, 2, { z: 3 }) }));
    expect(model.objects.get("m")?.z).toBe(3);
    expect(model.seq).toBe(5);

    applyOpEvent(model, opEvent(6, { op_id: "b", type: "update", id: "m", kind: "note", patch: { x: 50 } }));
    expect(model.objects.get("m")).toMatchObject({ x: 50, y: 2 });

    applyOpEvent(model, opEvent(7, { op_id: "c", type: "delete", id: "m" }));
    expect(model.objects.has("m")).toBe(false);
  });

  it("merges a meta patch into the chamber meta", () => {
    const model = createModel();
    applySnapshot(model, snapshot());
    applyOpEvent(model, opEvent(5, { op_id: "m", type: "meta", patch: { name: "The Drowned Crypt" } }));

    expect(model.meta).toEqual({ name: "The Drowned Crypt", skull: false });
  });

  it("starts the skull off for a snapshot without it", () => {
    const model = createModel();
    const old = { ...snapshot(), meta: { name: "The Sunken Vault" } } as unknown as Snapshot;
    applySnapshot(model, old);

    expect(model.meta.skull).toBe(false);
  });

  it("keeps the current skull when a meta op does not list it", () => {
    const model = createModel();
    applySnapshot(model, { ...snapshot(), meta: { ...snapshot().meta, skull: true } });
    applyOpEvent(model, opEvent(5, { op_id: "m", type: "meta", patch: { name: "The Drowned Crypt" } }));

    expect(model.meta.skull).toBe(true);
  });

  it("takes the skull value from a meta op that lists it", () => {
    const model = createModel();
    applySnapshot(model, snapshot());
    applyOpEvent(model, opEvent(5, { op_id: "m", type: "meta", patch: { skull: true } }));
    expect(model.meta.skull).toBe(true);

    applyOpEvent(model, opEvent(6, { op_id: "m2", type: "meta", patch: { skull: false } }));
    expect(model.meta.skull).toBe(false);
  });

  it("applies last-writer-wins per field, with props replaced wholesale", () => {
    const model = createModel();
    applySnapshot(model, snapshot());

    applyOpEvent(model, opEvent(5, { op_id: "1", type: "update", id: "n", kind: "note", patch: { x: 30, props: { text: "first", color: "#000000", size: 20, wrap: true } } }));
    applyOpEvent(model, opEvent(6, { op_id: "2", type: "update", id: "n", kind: "note", patch: { y: 40, props: { text: "second", color: "#ffffff", size: 14, wrap: true } } }));

    expect(model.objects.get("n")).toMatchObject({ x: 30, y: 40, props: { text: "second", color: "#ffffff", size: 14 } });
  });

  it("ignores a patch to an object it does not hold", () => {
    const model = createModel();
    applySnapshot(model, snapshot());
    applyOpEvent(model, opEvent(5, { op_id: "1", type: "update", id: "ghost", kind: "note", patch: { x: 1 } }));

    expect(model.objects.has("ghost")).toBe(false);
    expect(model.seq).toBe(5);
  });

  it("applies a delete's effects to the objects they name", () => {
    const model = createModel();
    applySnapshot(model, snapshot());
    applyOpEvent(model, opEvent(5, { op_id: "1", type: "delete", id: "r" }, [{ id: "n", patch: { parent: "", x: 10, y: 10 } }]));

    expect(model.objects.get("n")).toMatchObject({ parent: "", x: 10, y: 10 });
  });

  it("applies a revert's ops in order, then the line ends it put back", () => {
    const model = createModel();
    const rope = line("rope", 0, 0, [{ dx: 0, dy: 0 }, { dx: 50, dy: 50 }], {}, []);
    const labelled = { ...rope, props: { ...rope.props, label: "North road" } };
    applySnapshot(model, { ...snapshot(), objects: [room("r", 0, 0, 100, 100), labelled, note("gone", 0, 0)] });

    applyOpEvent(
      model,
      opEvent(
        5,
        {
          op_id: "v",
          type: "revert",
          seq: 3,
          ops: [
            { type: "add", object: note("n", 10, 10, { parent: "r", z: 2 }) },
            { type: "update", id: "r", kind: "room", patch: { x: 20 } },
            { type: "delete", id: "gone", effects: [], deleted: [] },
          ],
        },
        [{ id: "rope", points: [{ dx: 0, dy: 0 }, { object: "n" }] }],
      ),
    );

    expect(model.objects.get("n")).toMatchObject({ parent: "r", x: 10, y: 10, z: 2 });
    expect(model.objects.get("r")?.x).toBe(20);
    expect(model.objects.has("gone")).toBe(false);
    expect(model.objects.get("rope")?.props).toEqual({ ...labelled.props, points: [{ dx: 0, dy: 0 }, { object: "n" }] });
    expect(model.seq).toBe(5);
  });
});

describe("presence", () => {
  it("joins at the end, renames in place and leaves", () => {
    const model = createModel();
    applySnapshot(model, snapshot());

    applyPresence(model, { status: "join", client_id: "me", name: "Ada", count: 2 });
    expect(model.peers.map((peer) => peer.client_id)).toEqual(["other", "me"]);

    applyPresence(model, { status: "rename", client_id: "other", name: "Cy", count: 2 });
    expect(model.peers).toEqual([{ client_id: "other", name: "Cy" }, { client_id: "me", name: "Ada" }]);

    applyPresence(model, { status: "leave", client_id: "other", name: "Cy", count: 1 });
    expect(model.peers).toEqual([{ client_id: "me", name: "Ada" }]);
  });

  it("ignores a rename of someone it does not know", () => {
    const model = createModel();
    applyPresence(model, { status: "rename", client_id: "x", name: "X", count: 1 });

    expect(model.peers).toEqual([]);
  });
});

describe("new objects", () => {
  it("builds a note with its defaults", () => {
    expect(newNote("n", 3, 4)).toEqual({ id: "n", kind: "note", parent: "", x: 3, y: 4, w: 30, h: 20, rot: 0, props: { text: "", color: "#f2e3bd", size: 13, wrap: true } });
  });

  it("starts a dropped image at its pixel size at 100%, fitted within ten squares, keeping its aspect", () => {
    expect(newImage("i", 0, 0, { file: "f.png", natural_w: 800, natural_h: 200 })).toMatchObject({ w: 100, h: 25 });
    expect(newImage("i", 0, 0, { file: "f.png", natural_w: 400, natural_h: 401 })).toMatchObject({ w: 100 * (400 / 401), h: 100 });
    expect(newImage("i", 0, 0, { file: "f.png", natural_w: 40, natural_h: 20 })).toMatchObject({ w: 10, h: 5, props: { file: "f.png", natural_w: 40, natural_h: 20, label: "" } });
  });

  it("builds a box from any two corners", () => {
    expect(newBox("room", "r", { x: 50, y: 10 }, { x: 20, y: 40 })).toEqual({
      id: "r",
      kind: "room",
      parent: "",
      x: 20,
      y: 10,
      w: 30,
      h: 30,
      rot: 0,
      props: { shape: "rect", label: "", color: "#d9d2c3" },
    });
    expect(newBox("poi", "s", { x: 0, y: 0 }, { x: 1, y: 1 }).props).toEqual({ shape: "rect", label: "", color: "#c9a66b" });
  });

  it("centers a POI half a square across on its center", () => {
    expect(newPoi("f", { x: 50, y: 50 })).toMatchObject({ x: 47.5, y: 47.5, w: 5, h: 5 });
  });

  it("places a POI of the tool's size when the tool names one", () => {
    expect(newPoi("f", { x: 50, y: 50 }, { w: 30, h: 10 })).toMatchObject({ x: 35, y: 45, w: 30, h: 10 });
  });

  it("sizes a placed room 40 by 30 and a POI 5 by 5 unless the tool names a size", () => {
    expect(placedSizeOf("room", {})).toEqual({ w: 40, h: 30 });
    expect(placedSizeOf("room", { w: 60, h: -1 })).toEqual({ w: 60, h: 30 });
    expect(placedSizeOf("poi", { w: "12" })).toEqual({ w: 5, h: 5 });
  });

  it("places a clicked room of the tool's size centered on the click without snapping", () => {
    expect(newClickedRoom("r", { x: 107, y: 52 }, 0, { w: 30, h: 10 })).toMatchObject({ x: 92, y: 47, w: 30, h: 10, props: { shape: "rect" } });
  });

  it("snaps a clicked room's top-left corner to the grid, keeping its size", () => {
    expect(newClickedRoom("r", { x: 107, y: 52 }, 20, { w: 30, h: 10, shape: "ellipse" })).toMatchObject({ x: 100, y: 40, w: 30, h: 10, props: { shape: "ellipse" } });
  });

  it("keeps the tool's size out of a clicked room's props", () => {
    expect(newClickedRoom("r", { x: 0, y: 0 }, 0, { w: 30, h: 10 }).props).not.toHaveProperty("w");
  });

  it("places a point POI at its point, with no size", () => {
    expect(newPoi("f", { x: 35, y: 45 }, { shape: "point" })).toMatchObject({ x: 35, y: 45, w: 0, h: 0, props: { shape: "point" } });
  });

  it("applies tool options to a new box, POI and polygon", () => {
    const style = { shape: "ellipse", color: "#123456" };

    expect(newBox("room", "r", { x: 0, y: 0 }, { x: 1, y: 1 }, style).props).toMatchObject(style);
    expect(newPoi("f", { x: 5, y: 5 }, { color: "#123456", shape: "ellipse" }).props).toEqual({ shape: "ellipse", label: "", color: "#123456" });

    expect(newBox("room", "r", { x: 0, y: 0 }, { x: 4, y: 2 }, { shape: "poly" }).props).toMatchObject({ shape: "poly", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] });

    const triangle = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }];

    expect(newPolygon("poi", "p", triangle, { ...style, shape: "point" })?.props).toMatchObject({ shape: "poly", color: "#123456" });
  });

  it("gives a new POI the tool's icon, and none for none", () => {
    expect(newPoi("f", { x: 5, y: 5 }, { icon: "star" }).props).toMatchObject({ icon: "star" });
    expect(newPoi("f", { x: 5, y: 5 }, { shape: "point", icon: "cross" }).props).toMatchObject({ shape: "point", icon: "cross" });
    expect(newPoi("f", { x: 5, y: 5 }, { icon: "none" }).props).not.toHaveProperty("icon");
    expect(newBox("room", "r", { x: 0, y: 0 }, { x: 1, y: 1 }, { icon: "star" }).props).not.toHaveProperty("icon");
  });

  it("fits a polygon's box to its vertices", () => {
    const polygon = newPolygon("room", "p", [{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 20, y: 50 }]);

    expect(polygon).toEqual({
      id: "p",
      kind: "room",
      parent: "",
      x: 10,
      y: 10,
      w: 20,
      h: 40,
      rot: 0,
      props: { shape: "poly", label: "", color: "#d9d2c3", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0.5, y: 1 }] },
    });
    expect(polygon && isPolygon(polygon)).toBe(true);
  });

  it("refuses a polygon of fewer than three vertices or no area", () => {
    expect(newPolygon("poi", "p", [{ x: 0, y: 0 }, { x: 10, y: 10 }])).toBeNull();
    expect(newPolygon("poi", "p", [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }])).toBeNull();
  });
});

describe("kinds", () => {
  it("resizes notes, images, rooms and POIs other than points only", () => {
    expect(["note", "image", "room", "poi", "line"].map((kind) => isResizable({ kind }))).toEqual([true, true, true, true, false]);
    expect(isResizable(point("p", 0, 0))).toBe(false);
  });

  it("calls only a poly room or POI a polygon", () => {
    expect(isPolygon(room("r", 0, 0, 1, 1, {}, { shape: "poly", points: [] }))).toBe(true);
    expect(isPolygon(poi("p", 0, 0, {}, { shape: "poly", points: [] }))).toBe(true);
    expect(isPolygon(poi("s", 0, 0))).toBe(false);
    expect(isPolygon(note("n", 0, 0))).toBe(false);
    expect(isPolygon(undefined)).toBe(false);
  });
});

describe("draw order", () => {
  it("orders by z, then by id", () => {
    expect(byZThenId({ id: "a", z: 2 }, { id: "b", z: 1 })).toBeGreaterThan(0);
    expect(byZThenId({ id: "a", z: 1 }, { id: "b", z: 1 })).toBe(-1);
    expect(byZThenId({ id: "b", z: 1 }, { id: "a", z: 1 })).toBe(1);
    expect(byZThenId({ id: "a", z: 1 }, { id: "a", z: 1 })).toBe(0);
  });

  it("draws every room before every non-room object", () => {
    const objects = objectsOf(
      room("r2", 0, 0, 10, 10, { z: 5 }),
      note("child", 0, 0, { parent: "r1", z: -10 }),
      room("r1", 0, 0, 10, 10, { z: 100 }),
      note("loose", 0, 0, { z: 3 }),
      poi("gate", 0, 0, { z: 2 }),
    );

    expect(drawOrder(objects).map((object) => object.id)).toEqual(["r2", "r1", "child", "gate", "loose"]);
  });

  it("breaks ties by ascending id in each layer", () => {
    const objects = objectsOf(
      room("bbb", 0, 0, 10, 10),
      note("yyy", 0, 0, { z: 3 }),
      room("aaa", 0, 0, 10, 10),
      note("xxx", 0, 0, { z: 3 }),
    );

    expect(drawOrder(objects).map((object) => object.id)).toEqual(["aaa", "bbb", "xxx", "yyy"]);
  });
});

describe("previews", () => {
  it("overlays patches and adds without touching the model", () => {
    const objects = objectsOf(note("n", 0, 0, { z: 4 }));
    const preview = createPreview();
    preview.patches.set("n", { x: 9 });
    preview.patches.set("gone", { x: 1 });
    preview.adds.set("new", newNote("new", 1, 1));

    const shown = previewedObjects(objects, [preview]);

    expect(shown.get("n")?.x).toBe(9);
    expect(shown.get("new")?.z).toBe(5);
    expect(shown.has("gone")).toBe(false);
    expect(objects.get("n")?.x).toBe(0);
  });

  it("shows the model itself when there is no preview", () => {
    const objects = objectsOf(note("n", 0, 0));

    expect(previewedObjects(objects, [])).toBe(objects);
  });

  it("keeps the z an added object already has, and never re-adds a held id", () => {
    const objects = objectsOf(note("n", 0, 0, { z: 4 }));
    const preview = createPreview();
    preview.adds.set("n", newNote("n", 50, 50));
    preview.adds.set("z", { ...newNote("z", 0, 0), z: 1 });

    const shown = previewedObjects(objects, [preview]);

    expect(shown.get("n")?.x).toBe(0);
    expect(shown.get("z")?.z).toBe(1);
  });
});

describe("gesture patches", () => {
  it("is empty when nothing changed", () => {
    const object = note("n", 10, 20);

    expect(gesturePatch(object, { x: 10, y: 20, w: 100 }, [])).toEqual({});
  });

  it("carries only the changed fields, x and y together", () => {
    const object = note("n", 10, 20);

    expect(gesturePatch(object, { x: 15, y: 20 }, [])).toEqual({ x: 15, y: 20 });
    expect(gesturePatch(object, { w: 120, h: 60 }, [])).toEqual({ w: 120 });
  });

  it("carries the placement held by a pending op, with the position", () => {
    const object = note("n", 10, 20, { parent: "r" });

    expect(gesturePatch(object, { w: 120 }, ["parent"])).toEqual({ w: 120, parent: "r", x: 10, y: 20 });
  });

  it("names the placement fields a pending op has changed", () => {
    const committed = note("n", 10, 20);

    expect(pendingPlacement({ ...committed, x: 30, h: 70 }, committed)).toEqual(["x", "h"]);
    expect(pendingPlacement(committed, undefined)).toEqual(["parent", "x", "y", "w", "h"]);
  });

  it("restates an object against the parent it has by now", () => {
    const objects = objectsOf(room("r", 100, 50, 200, 200));
    const object = note("n", 30, 40);

    expect(reframed(object, { x: 0, y: 0 }, "", objects)).toBe(object);
    expect(reframed(object, { x: 0, y: 0 }, "r", objects)).toMatchObject({ parent: "r", x: -70, y: -10 });
  });
});

describe("props", () => {
  it("drops points when the shape stops being a polygon", () => {
    const props = { shape: "poly" as const, label: "", color: "#000000", points: [{ x: 0, y: 0 }] };

    expect(changedProps(props, { shape: "ellipse" })).toEqual({ shape: "ellipse", label: "", color: "#000000" });
    expect(changedProps(props, { color: "#111111" })).toEqual({ ...props, color: "#111111" });
  });
});

describe("withIcon", () => {
  it("sets an icon, and drops the key for none", () => {
    const props = { shape: "rect" as const, label: "", color: "#c9a66b" };

    expect(withIcon(props, "diamond")).toEqual({ ...props, icon: "diamond" });
    expect(withIcon({ ...props, icon: "star" }, "none")).toEqual(props);
  });
});

describe("shapePatch", () => {
  it("collapses a POI picked as a point to the center of its box", () => {
    expect(shapePatch(poi("a", 100, 100, { w: 20, h: 20 }), "point")).toEqual({ parent: "", x: 110, y: 110, w: 0, h: 0, props: { shape: "point", label: "", color: "#c9a66b" } });
  });

  it("keeps shape conversions in their parent's coordinates when a reparent lands first", () => {
    const conversions = [
      { object: poi("sized", 10, 20, { parent: "old", w: 20, h: 20 }, { shape: "ellipse" }), shape: "point", expected: { x: 20, y: 30, w: 0, h: 0 } },
      { object: point("point", 20, 30, { parent: "old" }), shape: "ellipse", expected: { x: 17.5, y: 27.5, w: 5, h: 5 } },
    ];

    for (const { object, shape, expected } of conversions) {
      const objects = objectsOf(object);
      const patch = shapePatch(object, shape);

      applyToObjects(objects, { type: "update", id: object.id, kind: "poi", patch: { parent: "new", x: 100, y: 100 } }, []);
      applyToObjects(objects, { type: "update", id: object.id, kind: "poi", patch }, []);

      expect(objects.get(object.id)).toMatchObject({ parent: "old", ...expected });
    }
  });

  it("gives a point picked as a sized shape a box half a grid period square around it", () => {
    expect(shapePatch(point("w", 150, 150), "rect")).toMatchObject({ x: 147.5, y: 147.5, w: 5, h: 5, props: { shape: "rect" } });
    expect(shapePatch(point("w", 150, 150), "ellipse")).toMatchObject({ x: 147.5, y: 147.5, w: 5, h: 5, props: { shape: "ellipse" } });
    expect(shapePatch(point("w", 150, 150), "poly")).toMatchObject({ x: 147.5, y: 147.5, w: 5, h: 5, props: { shape: "poly", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] } });
  });

  it("keeps a POI's icon through a change of shape", () => {
    const gate = poi("g", 100, 100, { w: 20, h: 20 }, { icon: "star" });

    for (const shape of ["point", "ellipse", "poly"]) {
      expect(shapePatch(gate, shape).props).toMatchObject({ shape, icon: "star" });
    }
  });

  it("traces a room's or rect POI's outline when picked as a polygon, and changes only props otherwise", () => {
    expect(shapePatch(poi("a", 0, 0), "poly")).toEqual({ props: { shape: "poly", label: "", color: "#c9a66b", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] } });
    expect(shapePatch(room("r", 0, 0, 10, 10, {}, { shape: "ellipse" }), "poly").props).toMatchObject({ shape: "poly" });
    expect(shapePatch(poi("p", 0, 0, { w: 20, h: 10 }, { shape: "ellipse" }), "poly").props).toMatchObject({ shape: "poly", points: expect.arrayContaining([{ x: 0.5, y: 0 }]) });
    expect(shapePatch(poi("p", 0, 0, { w: 20, h: 10 }, { shape: "ellipse" }), "poly").props).toHaveProperty("points.length", 16);
    expect(shapePatch(room("r", 0, 0, 10, 10, {}, { shape: "poly", points: [] }), "rect")).toEqual({ props: { shape: "rect", label: "", color: "#d9d2c3" } });
  });
});

describe("defaultColorOf", () => {
  it("names each kind's default color", () => {
    expect(defaultColorOf("room")).toBe("#d9d2c3");
    expect(defaultColorOf("note")).toBe("#f2e3bd");
    expect(defaultColorOf("line")).toBe("#4a4036");
    expect(defaultColorOf("poi")).toBe("#c9a66b");
  });

  it("matches the color of a new object", () => {
    expect(newBox("room", "a", { x: 0, y: 0 }, { x: 10, y: 10 }).props.color).toBe(defaultColorOf("room"));
  });
});
