import { describe, expect, it } from "vitest";

import { attachmentAt, lineEndAt, lineEnds, linePath, newLine, sameLineEnd } from "../src/domain/lines";
import { applyOpEvent, applySnapshot, createModel } from "../src/domain/model";
import { line, note, objectsOf, opEvent, room } from "./domain-fixtures";

describe("line ends", () => {
  it("resolves a Free end against the line's anchor", () => {
    expect(lineEnds(line("l", 10, 20, [{ dx: 0, dy: 0 }, { dx: 30, dy: -5 }]), new Map())).toEqual([{ x: 10, y: 20 }, { x: 40, y: 15 }]);
  });

  it("resolves an Attached end at its object's world center", () => {
    const objects = objectsOf(room("r", 100, 100, 200, 200), note("n", 10, 10, { parent: "r" }));

    expect(lineEnds(line("l", 0, 0, [{ dx: 0, dy: 0 }, { object: "n" }]), objects)).toEqual([{ x: 0, y: 0 }, { x: 160, y: 140 }]);
  });

  it("leaves an end whose object is gone at the anchor", () => {
    expect(lineEnds(line("l", 7, 8, [{ object: "gone" }, { dx: 1, dy: 1 }]), new Map())).toEqual([{ x: 7, y: 8 }, { x: 8, y: 9 }]);
  });

  it("follows the attached object when it moves, with no line op", () => {
    const model = createModel();
    applySnapshot(model, {
      client_id: "me",
      meta: { name: "", grid_period: 10, skull: false },
      seq: 1,
      objects: [note("n", 0, 0), line("l", 0, 0, [{ dx: 500, dy: 0 }, { object: "n" }])],
      peers: [],
    });

    applyOpEvent(model, opEvent(2, { op_id: "m", type: "update", id: "n", kind: "note", patch: { x: 200, y: 100 } }));

    expect(lineEnds(model.objects.get("l") as never, model.objects)[1]).toEqual({ x: 250, y: 130 });
  });

  it("frees an end through the delete's effects", () => {
    const model = createModel();
    applySnapshot(model, {
      client_id: "me",
      meta: { name: "", grid_period: 10, skull: false },
      seq: 1,
      objects: [note("n", 0, 0), line("l", 0, 0, [{ dx: 500, dy: 0 }, { object: "n" }])],
      peers: [],
    });

    const freed = { ...line("l", 0, 0, [{ dx: 500, dy: 0 }, { dx: 50, dy: 30 }]).props };
    applyOpEvent(model, opEvent(2, { op_id: "d", type: "delete", id: "n" }, [{ id: "l", patch: { props: freed } }]));

    expect(lineEnds(model.objects.get("l") as never, model.objects)).toEqual([{ x: 500, y: 0 }, { x: 50, y: 30 }]);
  });

  it("compares ends by attachment and offset", () => {
    expect(sameLineEnd({ object: "a" }, { object: "a" })).toBe(true);
    expect(sameLineEnd({ object: "a" }, { object: "b" })).toBe(false);
    expect(sameLineEnd({ dx: 1, dy: 2 }, { dx: 1, dy: 2 })).toBe(true);
    expect(sameLineEnd({ dx: 1, dy: 2 }, { dx: 1, dy: 3 })).toBe(false);
  });
});

describe("line paths", () => {
  it("runs straight between its ends", () => {
    expect(linePath(line("l", 0, 0, [{ dx: 0, dy: 0 }, { dx: 30, dy: 40 }]), new Map())).toEqual([{ x: 0, y: 0 }, { x: 30, y: 40 }]);
  });

  it("bends an elbow halfway along the wider axis", () => {
    const wide = line("l", 0, 0, [{ dx: 0, dy: 0 }, { dx: 100, dy: 40 }], {}, "elbow");
    const tall = line("l", 0, 0, [{ dx: 0, dy: 0 }, { dx: 40, dy: 100 }], {}, "elbow");
    const level = line("l", 0, 0, [{ dx: 0, dy: 0 }, { dx: 100, dy: 0 }], {}, "elbow");

    expect(linePath(wide, new Map())).toEqual([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 40 }, { x: 100, y: 40 }]);
    expect(linePath(tall, new Map())).toEqual([{ x: 0, y: 0 }, { x: 0, y: 50 }, { x: 40, y: 50 }, { x: 40, y: 100 }]);
    expect(linePath(level, new Map())).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  });

  it("stops where it leaves the outline of each attached object", () => {
    const objects = objectsOf(room("a", 0, 0, 100, 100), room("b", 300, 0, 100, 100));

    expect(linePath(line("l", 0, 0, [{ object: "a" }, { object: "b" }]), objects)).toEqual([{ x: 100, y: 50 }, { x: 300, y: 50 }]);
  });

  it("does not clip ends whose outlines overlap", () => {
    const objects = objectsOf(room("a", 0, 0, 100, 100), room("b", 10, 10, 100, 100));

    expect(linePath(line("l", 0, 0, [{ object: "a" }, { object: "b" }]), objects)).toEqual([{ x: 50, y: 50 }, { x: 60, y: 60 }]);
  });
});

describe("attaching", () => {
  const objects = objectsOf(room("r", 0, 0, 200, 200, { z: 1 }), note("n", 20, 20, { parent: "r", z: 1 }), line("l", 0, 0, [{ dx: 0, dy: 0 }, { dx: 500, dy: 500 }], { z: 9 }));

  it("attaches to the topmost object under the point, never a line", () => {
    expect(attachmentAt(objects, { x: 50, y: 50 }, 10)?.id).toBe("n");
    expect(attachmentAt(objects, { x: 150, y: 150 }, 10)?.id).toBe("r");
  });

  it("attaches to the nearest outline within reach", () => {
    expect(attachmentAt(objects, { x: 205, y: 50 }, 10)?.id).toBe("r");
    expect(attachmentAt(objects, { x: 215, y: 50 }, 10)).toBeNull();
  });

  it("frees an end released away from everything, snapped", () => {
    expect(lineEndAt({ x: 100, y: 100 }, { x: 400, y: 400 }, { x: 403, y: 398 }, objects, 10, 10)).toEqual({ dx: 300, dy: 300 });
    expect(lineEndAt({ x: 100, y: 100 }, { x: 50, y: 50 }, { x: 403, y: 398 }, objects, 10, 10)).toEqual({ object: "n" });
  });

  it("draws a new elbow line anchored at its snapped start", () => {
    expect(newLine("l2", { x: 302, y: 301 }, { x: 50, y: 50 }, objects, 10, 10)).toEqual({
      id: "l2",
      kind: "line",
      parent: "",
      x: 300,
      y: 300,
      w: 0,
      h: 0,
      rot: 0,
      props: { width: 4, route: "elbow", color: "#6b5b45", label: "", points: [{ dx: 0, dy: 0 }, { object: "n" }] },
    });
  });

  it("draws a new line with the route of its style", () => {
    expect(newLine("l2", { x: 302, y: 301 }, { x: 50, y: 50 }, objects, 10, 10, { route: "straight", color: "#aa0000" })?.props).toMatchObject({ route: "straight", color: "#6b5b45" });
  });

  it("ignores a route its style does not know", () => {
    expect(newLine("l2", { x: 302, y: 301 }, { x: 50, y: 50 }, objects, 10, 10, { route: "manual" })?.props).toMatchObject({ route: "elbow" });
  });

  it("refuses a line whose ends come to the same", () => {
    expect(newLine("l2", { x: 40, y: 40 }, { x: 60, y: 60 }, objects, 10, 10)).toBeNull();
  });
});
