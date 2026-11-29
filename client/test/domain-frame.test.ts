import { describe, expect, it } from "vitest";

import { copyOf, pasted } from "../src/domain/clipboard";
import { adoptedBy, anchorKeepingPatches, dropParent, worldAnchor } from "../src/domain/geometry";
import { inverseOps, recordOf } from "../src/domain/history";
import { groupMovers } from "../src/domain/group";
import { applyToObjects, newFrame } from "../src/domain/model";
import { frame, line, note, objectsOf, poi, room } from "./domain-fixtures";

describe("frames in the model", () => {
  it("anchors an object in a framed room against the room and the frame", () => {
    const objects = objectsOf(frame("f", 100, 100, 400, 400), room("r", 10, 20, 100, 100, { parent: "f" }), note("n", 5, 5, { parent: "r" }));

    expect(worldAnchor(objects.get("n")!, objects)).toEqual({ x: 115, y: 125 });
  });

  it("applies a frame delete's releases as given", () => {
    const objects = objectsOf(frame("f", 100, 100, 400, 400), note("n", 5, 6, { parent: "f" }));

    applyToObjects(objects, { type: "delete", id: "f" }, [{ id: "n", patch: { parent: "", x: 105, y: 106 } }]);

    expect(objects.has("f")).toBe(false);
    expect(objects.get("n")).toMatchObject({ parent: "", x: 105, y: 106 });
  });

  it("undoes a frame delete by re-adding the frame, then returning each released child to it", () => {
    const objects = objectsOf(frame("f", 100, 100, 400, 400), note("n", 5, 6, { parent: "f" }));
    const record = recordOf({ op: { type: "delete", id: "f" }, effects: [{ id: "n", patch: { parent: "", x: 105, y: 106 } }] }, objects);

    expect(inverseOps(record)).toEqual([
      { type: "add", object: objects.get("f") },
      { type: "update", id: "n", kind: "note", patch: { parent: "f", x: 5, y: 6 } },
    ]);
  });
});

describe("drawing a frame", () => {
  it("takes the default border and an empty label", () => {
    expect(newFrame("f", { x: 200, y: 140 }, { x: 40, y: 40 })).toEqual({
      id: "f",
      kind: "frame",
      parent: "",
      x: 40,
      y: 40,
      w: 160,
      h: 100,
      rot: 0,
      props: { weight: "fine", dash: "dashed", color: "#4a4036", label: "" },
    });
  });

  it("takes the weight, dash and color the tool names", () => {
    expect(newFrame("f", { x: 0, y: 0 }, { x: 10, y: 10 }, { weight: "bold", dash: "dotted", color: "#3d5a80" }).props).toEqual({
      weight: "bold",
      dash: "dotted",
      color: "#3d5a80",
      label: "",
    });
  });
});

describe("moving a frame", () => {
  it("patches neither its room nor its room's child", () => {
    const objects = objectsOf(frame("f", 20, 20, 200, 140), room("r", 20, 20, 60, 40, { parent: "f" }), note("n", 10, 10, { parent: "r" }));

    expect(groupMovers(["f", "r", "n"], objects).map((object) => object.id)).toEqual(["f"]);
  });
});

describe("the drop-parent among frames", () => {
  it("puts a room in the smallest frame holding its center", () => {
    const objects = objectsOf(frame("big", 0, 0, 400, 400), frame("small", 0, 0, 200, 200), room("r", 150, 150, 80, 80));

    expect(dropParent(objects.get("r")!, { x: 200, y: 200 }, objects)?.id).toBe("big");
    expect(dropParent(objects.get("r")!, { x: 100, y: 100 }, objects)?.id).toBe("small");
  });

  it("never puts a room in a room", () => {
    const objects = objectsOf(room("hall", 0, 0, 400, 400), room("r", 10, 10, 50, 50));

    expect(dropParent(objects.get("r")!, { x: 10, y: 10 }, objects)).toBeNull();
  });

  it("prefers a room to a frame for any other object", () => {
    const objects = objectsOf(frame("f", 0, 0, 400, 400), room("hall", 300, 300, 500, 500), poi("p", 0, 0));

    expect(dropParent(objects.get("p")!, { x: 320, y: 320 }, objects)?.id).toBe("hall");
    expect(dropParent(objects.get("p")!, { x: 100, y: 100 }, objects)?.id).toBe("f");
  });

  it("takes the topmost of two equal frames", () => {
    const objects = objectsOf(frame("under", 0, 0, 200, 200, { z: 1 }), frame("over", 0, 0, 200, 200, { z: 2 }), poi("p", 0, 0));

    expect(dropParent(objects.get("p")!, { x: 50, y: 50 }, objects)?.id).toBe("over");
  });

  it("gives a frame no parent", () => {
    const objects = objectsOf(frame("big", 0, 0, 400, 400), frame("f", 10, 10, 50, 50));

    expect(dropParent(objects.get("f")!, { x: 10, y: 10 }, objects)).toBeNull();
  });
});

describe("a drawn frame's adoptions", () => {
  it("takes world-parented objects inside it and leaves parented ones, frames and those outside", () => {
    const objects = objectsOf(
      room("r", 10, 10, 40, 40),
      note("n", 5, 5, { parent: "r", w: 10, h: 10 }),
      poi("p", 60, 60),
      poi("out", 500, 500),
      frame("other", 20, 20, 30, 30),
      line("l", 0, 0, [{ dx: 100, dy: 100 }, { dx: 150, dy: 150 }]),
      line("crossing", 0, 0, [{ dx: 100, dy: 100 }, { dx: 300, dy: 300 }]),
    );

    expect(adoptedBy(frame("f", 0, 0, 200, 200), objects).map((object) => object.id)).toEqual(["r", "p", "l"]);
  });
});

describe("a resize that moves a container's anchor", () => {
  it("offsets each direct child against the move", () => {
    const objects = objectsOf(frame("f", 40, 40, 160, 100), room("r", 20, 20, 50, 50, { parent: "f" }), note("n", 5, 5, { parent: "r" }));

    expect([...anchorKeepingPatches(objects.get("f")!, { x: 20, y: 30, w: 180, h: 110 }, objects)]).toEqual([["r", { parent: "f", x: 40, y: 30 }]]);
  });

  it("offsets nothing when the anchor stays", () => {
    const objects = objectsOf(room("r", 40, 40, 100, 80), note("n", 5, 5, { parent: "r" }));

    expect(anchorKeepingPatches(objects.get("r")!, { w: 120, h: 90 }, objects).size).toBe(0);
  });

  it("offsets nothing for an object that holds no children", () => {
    const objects = objectsOf(poi("p", 40, 40));

    expect(anchorKeepingPatches(objects.get("p")!, { x: 0, y: 0 }, objects).size).toBe(0);
  });
});

describe("copying a frame", () => {
  it("adds the frame, then its rooms, then their children, once each", () => {
    const objects = objectsOf(frame("f", 0, 0, 400, 400), room("r", 20, 20, 100, 100, { parent: "f" }), note("n", 5, 5, { parent: "r" }), poi("p", 200, 200, { parent: "f" }));
    const clipping = copyOf(["r", "f", "n"], objects)!;
    let next = 0;
    const paste = pasted(clipping, null, new Map(), 0, () => `new${(next += 1)}`);

    const kindOf = new Map(paste.objects.map((object) => [object.id, object.kind]));

    expect(paste.objects.map((object) => [object.kind, kindOf.get(object.parent) ?? ""])).toEqual([
      ["frame", ""],
      ["room", "frame"],
      ["poi", "frame"],
      ["note", "room"],
    ]);
    expect(paste.selection).toEqual(["new1"]);
  });
});
