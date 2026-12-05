import { describe, expect, it } from "vitest";

import { MAX_LINE_BENDS, attachmentAt, bendAt, decorationsWith, lineBends, lineEndAt, lineEnds, linePath, lineShape, newLine, orderedDecorations, sameLineEnd, withBends, withDecorations } from "../src/domain/lines";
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
      meta: { name: "", skull: false },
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
      meta: { name: "", skull: false },
      seq: 1,
      objects: [note("n", 0, 0), line("l", 0, 0, [{ dx: 500, dy: 0 }, { object: "n" }])],
      peers: [],
    });

    applyOpEvent(model, opEvent(2, { op_id: "d", type: "delete", id: "n" }, [{ id: "l", points: [{ dx: 500, dy: 0 }, { dx: 50, dy: 30 }] }]));

    expect(lineEnds(model.objects.get("l") as never, model.objects)).toEqual([{ x: 500, y: 0 }, { x: 50, y: 30 }]);
  });

  it("keeps a freed line's other props", () => {
    const model = createModel();
    const plain = line("l", 0, 0, [{ dx: 500, dy: 0 }, { object: "n" }], {}, [{ dx: 100, dy: 50 }]);
    const labelled = { ...plain, props: { ...plain.props, label: "North road", weight: "bold" as const } };
    applySnapshot(model, { client_id: "me", meta: { name: "", skull: false }, seq: 1, objects: [note("n", 0, 0), labelled], peers: [] });

    applyOpEvent(model, opEvent(2, { op_id: "d", type: "delete", id: "n" }, [{ id: "l", points: [{ dx: 500, dy: 0 }, { dx: 15, dy: 20 }] }]));

    expect(model.objects.get("l")).toEqual({ ...labelled, props: { ...labelled.props, points: [{ dx: 500, dy: 0 }, { dx: 15, dy: 20 }] } });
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

  it("curves through each bend, against its anchor", () => {
    const path = linePath(line("l", 10, 10, [{ dx: 0, dy: 0 }, { dx: 200, dy: 0 }], {}, [{ dx: 100, dy: 50 }]), new Map());

    expect(path[0]).toEqual({ x: 10, y: 10 });
    expect(path.at(-1)).toEqual({ x: 210, y: 10 });
    expect(path).toContainEqual({ x: 110, y: 60 });
    expect(path.length).toBeGreaterThan(10);
  });

  it("ignores a route stored by an older client", () => {
    const legacy = line("l", 0, 0, [{ dx: 0, dy: 0 }, { dx: 100, dy: 40 }]);
    (legacy.props as unknown as Record<string, unknown>).route = "elbow";

    expect(linePath(legacy, new Map())).toEqual([{ x: 0, y: 0 }, { x: 100, y: 40 }]);
  });

  it("clips a curved line where it leaves an attached outline", () => {
    const objects = objectsOf(room("a", 0, 0, 100, 100), room("b", 300, 0, 100, 100));
    const path = linePath(line("l", 0, 0, [{ object: "a" }, { object: "b" }], {}, [{ dx: 200, dy: 200 }]), objects);

    const onEdge = (point: { x: number; y: number }, side: number): number => Math.min(Math.abs(point.x - side), Math.abs(point.y - 100));

    expect(onEdge(path[0]!, 100)).toBeCloseTo(0, 6);
    expect(path[0]!.y).toBeGreaterThan(50);
    expect(onEdge(path.at(-1)!, 300)).toBeCloseTo(0, 6);
    expect(path).toContainEqual({ x: 200, y: 200 });
  });

  it("keeps its bends in the world when an attached object moves, with no op", () => {
    const bent = line("l", 10, 20, [{ object: "a" }, { dx: 300, dy: 50 }], {}, [{ dx: 165, dy: -95 }]);
    const near = objectsOf(room("a", 0, 0, 100, 100));
    const moved = objectsOf(room("a", 550, 250, 100, 100));

    expect(lineBends(bent, near)).toEqual([{ x: 175, y: -75 }]);
    expect(lineShape(bent, near).bends).toEqual([{ x: 175, y: -75 }]);
    expect(lineShape(bent, moved).bends).toEqual([{ x: 175, y: -75 }]);
  });

  it("moves its bends with its anchor", () => {
    const bent = line("l", 10, 20, [{ dx: 0, dy: 0 }, { dx: 300, dy: 50 }], {}, [{ dx: 100, dy: 100 }]);

    expect(lineBends({ ...bent, x: 23, y: 67 }, new Map())).toEqual([{ x: 123, y: 167 }]);
  });

  it("finds the bend at a world point against the anchor, unsnapped", () => {
    expect(bendAt({ x: 10, y: 20 }, { x: 77.5, y: 91 })).toEqual({ dx: 67.5, dy: 71 });
  });

  it("leaves an empty bends out of the props", () => {
    const props = line("l", 0, 0, [{ dx: 0, dy: 0 }, { dx: 1, dy: 1 }], {}, [{ dx: 5, dy: 5 }]).props;

    expect(withBends(props, [])).not.toHaveProperty("bends");
    expect(withBends(props, [{ dx: 1, dy: 2 }]).bends).toEqual([{ dx: 1, dy: 2 }]);
  });

  it("lists decorations once each, double before crossed, leaving out what it does not know", () => {
    expect(orderedDecorations(["crossed", "wavy", "double", "crossed"])).toEqual(["double", "crossed"]);
    expect(orderedDecorations(undefined)).toEqual([]);
    expect(orderedDecorations("double")).toEqual([]);
  });

  it("leaves an empty decorations out of the props", () => {
    const props = { ...line("l", 0, 0, [{ dx: 0, dy: 0 }, { dx: 1, dy: 1 }]).props, decorations: ["double" as const] };

    expect(withDecorations(props, [])).not.toHaveProperty("decorations");
    expect(withDecorations(props, ["crossed", "double"]).decorations).toEqual(["double", "crossed"]);
  });

  it("turns one decoration on or off, keeping the order", () => {
    expect(decorationsWith(["crossed"], "double", true)).toEqual(["double", "crossed"]);
    expect(decorationsWith(["double", "crossed"], "crossed", false)).toEqual(["double"]);
    expect(decorationsWith(["double"], "double", false)).toEqual([]);
    expect(decorationsWith(undefined, "crossed", true)).toEqual(["crossed"]);
  });

  it("offers a span handle between the knots of a looped line", () => {
    const objects = objectsOf(room("a", 0, 0, 100, 100));
    const looped = line("l", 0, 0, [{ object: "a" }, { object: "a" }], {}, [{ dx: 50, dy: 300 }]);

    expect(lineShape(looped, objects).bends).toEqual([{ x: 50, y: 300 }]);
    expect(lineShape(looped, objects).middles).toHaveLength(2);
  });

  it("offers each span's handle in the middle of what is drawn of it", () => {
    const objects = objectsOf(room("a", 0, 0, 100, 100));
    const shape = lineShape(line("l", 0, 0, [{ object: "a" }, { dx: 300, dy: 50 }]), objects);

    expect(shape.middles).toEqual([{ x: 200, y: 50 }]);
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

  it("draws a new line anchored at its snapped start", () => {
    expect(newLine("l2", [{ x: 302, y: 301 }, { x: 50, y: 50 }], objects, 10, 10, 8)).toEqual({
      id: "l2",
      kind: "line",
      parent: "",
      x: 300,
      y: 300,
      w: 0,
      h: 0,
      rot: 0,
      props: { weight: "fine", dash: "solid", color: "#4a4036", label: "", points: [{ dx: 0, dy: 0 }, { object: "n" }] },
    });
  });

  it("draws a new line with the weight, dash and color of its style", () => {
    expect(newLine("l2", [{ x: 302, y: 301 }, { x: 50, y: 50 }], objects, 10, 10, 8, { weight: "bold", dash: "dotted", color: "#aa0000" })?.props).toMatchObject({ weight: "bold", dash: "dotted", color: "#aa0000" });
  });

  it("draws a new line with the decorations of its style, in order", () => {
    expect(newLine("l2", [{ x: 302, y: 301 }, { x: 50, y: 50 }], objects, 10, 10, 8, { decorations: ["crossed", "double"] })?.props.decorations).toEqual(["double", "crossed"]);
  });

  it("draws a new line without decorations when its style has none", () => {
    expect(newLine("l2", [{ x: 302, y: 301 }, { x: 50, y: 50 }], objects, 10, 10, 8, { decorations: [] })?.props).not.toHaveProperty("decorations");
  });

  it("ignores a style it does not know", () => {
    expect(newLine("l2", [{ x: 302, y: 301 }, { x: 50, y: 50 }], objects, 10, 10, 8, { weight: "huge", dash: "wavy", color: "red" })?.props).toMatchObject({ weight: "fine", dash: "solid", color: "#4a4036" });
  });

  it("refuses a line whose ends come to the same", () => {
    expect(newLine("l2", [{ x: 40, y: 40 }, { x: 60, y: 60 }], objects, 10, 10, 8)).toBeNull();
    expect(newLine("l2", [{ x: 400, y: 400 }], objects, 10, 10, 8)).toBeNull();
  });

  it("draws a near-straight stroke as a line with no bends", () => {
    const wobbly = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((step) => ({ x: 400 + step * 30, y: 400 + (step % 2 ? 3 : -3) }));

    expect(newLine("l2", wobbly, objects, 10, 10, 8)?.props.bends).toBeUndefined();
  });

  it("bends a curved stroke through its turns, relative to the anchor, unsnapped", () => {
    const hook = [
      { x: 302, y: 301 },
      { x: 350, y: 303 },
      { x: 401, y: 302 },
      { x: 403, y: 350 },
      { x: 404, y: 401 },
    ];

    expect(newLine("l2", hook, objects, 10, 10, 8)?.props.bends).toEqual([{ dx: 101, dy: 2 }]);
  });

  it("drops bends a stroke made inside an outline its end attaches to", () => {
    const fromNote = [
      { x: 30, y: 30 },
      { x: 90, y: 40 },
      { x: 60, y: 70 },
      { x: 400, y: 400 },
    ];

    const drawn = newLine("l2", fromNote, objects, 10, 10, 8)?.props;

    expect(drawn).toMatchObject({ points: [{ object: "n" }, { dx: 370, dy: 370 }] });
    expect(drawn?.bends).toBeUndefined();
  });

  it("gives a line no more bends than it may have", () => {
    const zigzag = Array.from({ length: 200 }, (_, step) => ({ x: 400 + step * 5, y: 400 + (step % 2 ? 40 : 0) }));

    expect(newLine("l2", zigzag, objects, 10, 10, 1)?.props.bends).toHaveLength(MAX_LINE_BENDS);
  });
});

describe("drawing a line between attached objects", () => {
  it("bends where the stroke turned, against the line's anchor", () => {
    const objects = objectsOf(room("a", 0, 0, 100, 100), room("b", 400, 0, 100, 100));
    const arch = [
      { x: 90, y: 50 },
      { x: 250, y: 300 },
      { x: 410, y: 50 },
    ];
    const drawn = newLine("l2", arch, objects, 10, 10, 8)!;

    expect(drawn.props.points).toEqual([{ object: "a" }, { object: "b" }]);
    expect(lineBends(drawn, objects)).toEqual([{ x: 250, y: 300 }]);
  });
});
