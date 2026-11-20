import { describe, expect, it } from "vitest";

import { worldAnchor } from "../src/domain/geometry";
import { groupDragPatches, groupDropPatches, groupMovers, groupOffset } from "../src/domain/group";
import { line, note, objectsOf, poi, room } from "./domain-fixtures";

describe("group movers", () => {
  it("leaves out a child whose room is selected", () => {
    const objects = objectsOf(room("r", 100, 100, 100, 100), note("n", 10, 10, { parent: "r" }), note("m", 300, 300));

    expect(groupMovers(["r", "n", "m"], objects).map((object) => object.id)).toEqual(["r", "m"]);
  });

  it("keeps a child whose room is not selected", () => {
    const objects = objectsOf(room("r", 100, 100, 100, 100), note("n", 10, 10, { parent: "r" }), note("m", 300, 300));

    expect(groupMovers(["n", "m"], objects).map((object) => object.id)).toEqual(["n", "m"]);
  });

  it("leaves out a line with no Free end but keeps one with a Free end", () => {
    const objects = objectsOf(note("a", 0, 0), note("b", 300, 0), line("tied", 0, 0, [{ object: "a" }, { object: "b" }]), line("loose", 0, 0, [{ object: "a" }, { dx: 50, dy: 50 }]));

    expect(groupMovers(["a", "b", "tied", "loose"], objects).map((object) => object.id)).toEqual(["a", "b", "loose"]);
  });

  it("keeps a line with no Free end that has bends, to carry them", () => {
    const objects = objectsOf(note("a", 0, 0), note("b", 300, 0), line("bent", 0, 0, [{ object: "a" }, { object: "b" }], {}, [{ dx: 200, dy: 200 }]));

    expect(groupMovers(["a", "b", "bent"], objects).map((object) => object.id)).toEqual(["a", "b", "bent"]);
  });

  it("skips selected ids that are not shown", () => {
    expect(groupMovers(["gone"], objectsOf())).toEqual([]);
  });
});

describe("group offset", () => {
  it("snaps the dragged object to the grid and moves the group by as much", () => {
    const objects = objectsOf(note("a", 100, 100));

    expect(groupOffset(objects.get("a")!, { x: 53, y: 107 }, objects, 10)).toEqual({ x: 50, y: 110 });
  });

  it("snaps a POI to the half-grid", () => {
    const objects = objectsOf(poi("p", 100, 100));

    expect(groupOffset(objects.get("p")!, { x: 7, y: 2 }, objects, 10)).toEqual({ x: 5, y: 0 });
  });

  it("follows the pointer exactly without a grid", () => {
    const objects = objectsOf(note("a", 100, 100));

    expect(groupOffset(objects.get("a")!, { x: 3.5, y: -2 }, objects, 0)).toEqual({ x: 3.5, y: -2 });
  });

  it("moves a line with no Free end by the pointer's travel, unsnapped", () => {
    const objects = objectsOf(note("a", 0, 0), note("b", 300, 0), line("bent", 0, 0, [{ object: "a" }, { object: "b" }], {}, [{ dx: 200, dy: 200 }]));

    expect(groupOffset(objects.get("bent")!, { x: 13, y: 47 }, objects, 25)).toEqual({ x: 13, y: 47 });
  });

  it("never snaps a POI to a room's outline", () => {
    const objects = objectsOf(room("r", 100, 100, 100, 100), poi("p", 302, 100));

    expect(groupOffset(objects.get("p")!, { x: -110, y: 0 }, objects, 10)).toEqual({ x: -112, y: 0 });
  });
});

describe("group drag patches", () => {
  it("moves each object under the parent it has", () => {
    const movers = [note("a", 100, 100), note("n", 10, 10, { parent: "r" })];

    expect(groupDragPatches(movers, { x: 5, y: -5 })).toEqual(
      new Map([
        ["a", { x: 105, y: 95 }],
        ["n", { x: 15, y: 5 }],
      ]),
    );
  });

  it("patches nothing when the group did not move", () => {
    expect(groupDragPatches([note("a", 100, 100)], { x: 0, y: 0 }).size).toBe(0);
  });
});

describe("group drop patches", () => {
  it("parents an object by where it lands", () => {
    const objects = objectsOf(room("hall", 300, 100, 100, 100), note("a", 100, 300, { w: 20, h: 20 }), note("b", 100, 100, { w: 20, h: 20 }));
    const movers = [objects.get("a")!, objects.get("b")!];

    expect(groupDropPatches(movers, { x: 240, y: 40 }, objects)).toEqual(
      new Map([
        ["a", { parent: "", x: 340, y: 340 }],
        ["b", { parent: "hall", x: 40, y: 40 }],
      ]),
    );
  });

  it("parents by where moved rooms land", () => {
    const objects = objectsOf(room("hall", 0, 0, 100, 100), note("a", 40, 40, { w: 20, h: 20 }));
    const movers = [objects.get("hall")!, objects.get("a")!];

    expect(groupDropPatches(movers, { x: 300, y: 300 }, objects)).toEqual(
      new Map([
        ["hall", { parent: "", x: 300, y: 300 }],
        ["a", { parent: "hall", x: 40, y: 40 }],
      ]),
    );
  });

  it("unparents an object dropped out of every room, in world coordinates", () => {
    const objects = objectsOf(room("hall", 100, 100, 100, 100), note("n", 10, 10, { parent: "hall", w: 20, h: 20 }), note("m", 400, 400));
    const movers = [objects.get("n")!, objects.get("m")!];

    expect(groupDropPatches(movers, { x: 0, y: 300 }, objects).get("n")).toEqual({ parent: "", x: 110, y: 410 });
  });

  it("parents a line by where both its ends land, carrying its Free ends", () => {
    const objects = objectsOf(room("hall", 0, 0, 500, 500), line("l", 10, 10, [{ dx: 0, dy: 0 }, { dx: 20, dy: 0 }]));

    expect(groupDropPatches([objects.get("l")!], { x: 30, y: 30 }, objects).get("l")).toEqual({ parent: "hall", x: 40, y: 40 });
    expect(groupDropPatches([objects.get("l")!], { x: 480, y: 30 }, objects).get("l")).toEqual({ parent: "", x: 490, y: 40 });
  });

  it("lands an object someone reparented since the press where the move takes it in the world", () => {
    const atPress = objectsOf(room("hall", 50, 50, 200, 200), note("n", 100, 100, { w: 20, h: 20 }), note("m", 400, 400));
    const offset = groupOffset(atPress.get("m")!, { x: 10, y: 0 }, atPress, 10);
    const atDrop = new Map(atPress).set("n", note("n", 50, 50, { parent: "hall", w: 20, h: 20 }));
    const patch = groupDropPatches([atDrop.get("n")!, atDrop.get("m")!], offset, atDrop).get("n")!;
    const landed = { ...atDrop.get("n")!, ...patch };

    expect(patch.parent).toBe("hall");
    expect(worldAnchor(landed, atDrop)).toEqual({ x: 110, y: 100 });
  });

  it("names the parent in every patch, so the patch frames its coordinates", () => {
    const objects = objectsOf(room("hall", 100, 100, 100, 100), note("n", 10, 10, { parent: "hall", w: 20, h: 20 }));

    expect(groupDropPatches([objects.get("n")!], { x: 10, y: 0 }, objects).get("n")).toEqual({ parent: "hall", x: 20, y: 10 });
  });

  it("patches nothing when the group did not move", () => {
    const objects = objectsOf(note("a", 0, 0));

    expect(groupDropPatches([objects.get("a")!], { x: 0, y: 0 }, objects).size).toBe(0);
  });
});
