import { describe, expect, it } from "vitest";

import { worldAnchor } from "../src/domain/geometry";
import { inverseOps, recordOf } from "../src/domain/history";
import { groupMovers } from "../src/domain/group";
import { applyToObjects, newFrame } from "../src/domain/model";
import { frame, note, objectsOf, room } from "./domain-fixtures";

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
