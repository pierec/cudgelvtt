import { describe, expect, it } from "vitest";

import {
  applyOpEvent,
  applyPresence,
  applySnapshot,
  changedProps,
  createModel,
  createPreview,
  defaultColorOf,
  gesturePatch,
  isPolygon,
  isResizable,
  newBox,
  newPoi,
  shapePatch,
  newImage,
  newNote,
  newPolygon,
  ownName,
  pendingPlacement,
  previewedObjects,
  reframed,
  styleChange,
  styleOf,
} from "../src/domain/model";
import { byZThenId, drawOrder } from "../src/domain/order";
import type { Snapshot } from "../src/domain/wire";
import { poi, line, note, objectsOf, opEvent, point, room } from "./domain-fixtures";

function snapshot(): Snapshot {
  return {
    client_id: "me",
    meta: { name: "The Sunken Vault", grid_period: 10, skull: false },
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
    expect(model.meta).toEqual({ name: "The Sunken Vault", grid_period: 10, skull: false });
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

  it("adds, updates, deletes and clears objects from op events and takes their seq", () => {
    const model = createModel();
    applySnapshot(model, snapshot());

    applyOpEvent(model, opEvent(5, { op_id: "a", type: "add", object: note("m", 1, 2, { z: 3 }) }));
    expect(model.objects.get("m")?.z).toBe(3);
    expect(model.seq).toBe(5);

    applyOpEvent(model, opEvent(6, { op_id: "b", type: "update", id: "m", kind: "note", patch: { x: 50 } }));
    expect(model.objects.get("m")).toMatchObject({ x: 50, y: 2 });

    applyOpEvent(model, opEvent(7, { op_id: "c", type: "delete", id: "m" }));
    expect(model.objects.has("m")).toBe(false);

    applyOpEvent(model, opEvent(8, { op_id: "d", type: "clear" }));
    expect(model.objects.size).toBe(0);
    expect(model.seq).toBe(8);
  });

  it("merges a meta patch into the chamber meta", () => {
    const model = createModel();
    applySnapshot(model, snapshot());
    applyOpEvent(model, opEvent(5, { op_id: "m", type: "meta", patch: { grid_period: 25 } }));

    expect(model.meta).toEqual({ name: "The Sunken Vault", grid_period: 25, skull: false });
  });

  it("starts the skull off for a snapshot without it", () => {
    const model = createModel();
    const old = { ...snapshot(), meta: { name: "The Sunken Vault", grid_period: 10 } } as unknown as Snapshot;
    applySnapshot(model, old);

    expect(model.meta.skull).toBe(false);
  });

  it("keeps the current skull when a meta op does not list it", () => {
    const model = createModel();
    applySnapshot(model, { ...snapshot(), meta: { ...snapshot().meta, skull: true } });
    applyOpEvent(model, opEvent(5, { op_id: "m", type: "meta", patch: { grid_period: 25 } }));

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
    expect(newNote("n", 3, 4)).toEqual({ id: "n", kind: "note", parent: "", x: 3, y: 4, w: 100, h: 60, rot: 0, props: { text: "", color: "#f2e3bd", size: 14, wrap: true } });
  });

  it("fits a dropped image within 400 on its longer side, keeping its aspect", () => {
    expect(newImage("i", 0, 0, { file: "f.png", natural_w: 800, natural_h: 200 })).toMatchObject({ w: 400, h: 100 });
    expect(newImage("i", 0, 0, { file: "f.png", natural_w: 40, natural_h: 20 })).toMatchObject({ w: 40, h: 20, props: { file: "f.png", natural_w: 40, natural_h: 20, label: "" } });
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

  it("centers a POI on one grid period, or the default period without a grid", () => {
    expect(newPoi("f", { x: 50, y: 50 }, 20)).toMatchObject({ x: 40, y: 40, w: 20, h: 20 });
    expect(newPoi("f", { x: 50, y: 50 }, 0)).toMatchObject({ x: 45, y: 45, w: 10, h: 10 });
  });

  it("places a point POI at its point, with no size", () => {
    expect(newPoi("f", { x: 35, y: 45 }, 10, { shape: "point" })).toMatchObject({ x: 35, y: 45, w: 0, h: 0, props: { shape: "point" } });
  });

  it("applies tool options to a new box, POI and polygon", () => {
    const style = { shape: "ellipse", color: "#123456" };

    expect(newBox("room", "r", { x: 0, y: 0 }, { x: 1, y: 1 }, style).props).toMatchObject(style);
    expect(newPoi("f", { x: 5, y: 5 }, 10, { color: "#123456", shape: "ellipse" }).props).toEqual({ shape: "rect", label: "", color: "#123456" });

    expect(newBox("room", "r", { x: 0, y: 0 }, { x: 4, y: 2 }, { shape: "poly" }).props).toMatchObject({ shape: "poly", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] });

    const triangle = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }];

    expect(newPolygon("poi", "p", triangle, { ...style, shape: "point" })?.props).toMatchObject({ shape: "poly", color: "#123456" });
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

describe("props and style", () => {
  it("drops points when the shape stops being a polygon", () => {
    const props = { shape: "poly" as const, label: "", color: "#000000", points: [{ x: 0, y: 0 }] };

    expect(changedProps(props, { shape: "ellipse" })).toEqual({ shape: "ellipse", label: "", color: "#000000" });
    expect(changedProps(props, { color: "#111111" })).toEqual({ ...props, color: "#111111" });
  });

  it("passes on a kind's style fields, never the poly shape", () => {
    expect(styleOf(room("r", 0, 0, 1, 1, {}, { shape: "ellipse", color: "#123456" }))).toEqual({ color: "#123456", shape: "ellipse" });
    expect(styleOf(room("r", 0, 0, 1, 1, {}, { shape: "poly" }))).toEqual({ color: "#d9d2c3" });
    expect(styleOf(line("l", 0, 0, []))).toEqual({ color: "#6b5b45", width: 4, route: "straight" });
    expect(styleOf({ ...newNote("n", 0, 0), kind: "image", props: { file: "f", natural_w: 1, natural_h: 1, label: "" } })).toEqual({});
  });

  it("passes on a note's color, size and wrap", () => {
    const sheet = note("s", 0, 0, { props: { text: "HP", color: "#123456", size: 12, wrap: false } });

    expect(styleOf(sheet)).toEqual({ color: "#123456", size: 12, wrap: false });
    expect(styleChange(note("n", 0, 0), styleOf(sheet))).toEqual({ color: "#123456", size: 12, wrap: false });
  });

  it("passes on only a POI's color", () => {
    expect(styleOf(poi("p", 0, 0, {}, { shape: "point", color: "#123456" }))).toEqual({ color: "#123456" });
    expect(styleChange(poi("p", 0, 0), { color: "#c9a66b", shape: "rect" })).toEqual({});
  });

  it("applies only the style fields that differ and the kind has", () => {
    const target = poi("f", 0, 0);

    expect(styleChange(target, { color: "#c9a66b", shape: "ellipse" })).toEqual({});
    expect(styleChange(target, { color: "#000000", width: 9 })).toEqual({ color: "#000000" });
  });
});

describe("shapePatch", () => {
  it("collapses a POI picked as a point to the center of its box", () => {
    expect(shapePatch(poi("a", 100, 100, { w: 20, h: 20 }), "point", 10)).toEqual({ x: 110, y: 110, w: 0, h: 0, props: { shape: "point", label: "", color: "#c9a66b" } });
  });

  it("gives a point picked as a rect or polygon a box one grid period square around it", () => {
    expect(shapePatch(point("w", 150, 150), "rect", 10)).toMatchObject({ x: 145, y: 145, w: 10, h: 10, props: { shape: "rect" } });
    expect(shapePatch(point("w", 150, 150), "poly", 0)).toMatchObject({ x: 145, y: 145, w: 10, h: 10, props: { shape: "poly", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] } });
  });

  it("traces a room's or rect POI's outline when picked as a polygon, and changes only props otherwise", () => {
    expect(shapePatch(poi("a", 0, 0), "poly", 10)).toEqual({ props: { shape: "poly", label: "", color: "#c9a66b", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] } });
    expect(shapePatch(room("r", 0, 0, 10, 10, {}, { shape: "ellipse" }), "poly", 10).props).toMatchObject({ shape: "poly" });
    expect(shapePatch(room("r", 0, 0, 10, 10, {}, { shape: "poly", points: [] }), "rect", 10)).toEqual({ props: { shape: "rect", label: "", color: "#d9d2c3" } });
  });
});

describe("defaultColorOf", () => {
  it("names each kind's default color", () => {
    expect(defaultColorOf("room")).toBe("#d9d2c3");
    expect(defaultColorOf("note")).toBe("#f2e3bd");
    expect(defaultColorOf("line")).toBe("#6b5b45");
    expect(defaultColorOf("poi")).toBe("#c9a66b");
  });

  it("matches the color of a new object", () => {
    expect(newBox("room", "a", { x: 0, y: 0 }, { x: 10, y: 10 }).props.color).toBe(defaultColorOf("room"));
  });
});
