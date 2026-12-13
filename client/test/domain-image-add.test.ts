import { describe, expect, it } from "vitest";

import { containerChange, droppedImageAdd, issuedImageAdd, pastedImageAdd } from "../src/domain/image-add";
import { frame, note, objectsOf, room } from "./domain-fixtures";

const size = { width: 400, height: 200 };

describe("an image add's placeholder", () => {
  it("takes the id and snapped box its drop will add", () => {
    const placed = droppedImageAdd("i", size, { x: 152, y: 103 }, objectsOf(note("n", 0, 0)), 10);

    expect(placed).toMatchObject({ id: "i", kind: "image", x: 150, y: 105, w: 100, h: 50 });
  });

  it("centers a paste on the pointer with the same id and box", () => {
    const placed = pastedImageAdd("i", size, { x: 150, y: 100 }, objectsOf(), 0);

    expect(placed).toMatchObject({ id: "i", kind: "image", x: 100, y: 75, w: 100, h: 50 });
  });

  it("centers a paste off the board one square right and down", () => {
    const placed = pastedImageAdd("i", size, null, objectsOf(), 0);

    expect(placed).toMatchObject({ x: 10, y: 10 });
  });

  it("parents a drop into the room it lands in", () => {
    const hall = room("hall", 0, 0, 200, 200);
    const placed = droppedImageAdd("i", size, { x: 50, y: 50 }, objectsOf(hall), 0);

    expect(placed.parent).toBe("hall");
  });

  it("keeps the shown box while putting reported dimensions into props", () => {
    const placeholder = droppedImageAdd("i", size, { x: 150, y: 100 }, objectsOf(), 0);
    const added = issuedImageAdd(placeholder, { file: "b.png", natural_w: 800, natural_h: 400 });

    expect(added).toMatchObject({ id: "i", x: 150, y: 100, w: 100, h: 50, props: { file: "b.png", natural_w: 800, natural_h: 400, label: "" } });
  });
});

describe("a change of the container holding a placeholder", () => {
  const hall = room("hall", 40, 40, 100, 80);
  const held = { ...droppedImageAdd("i", size, { x: 0, y: 0 }, objectsOf(), 0), parent: "hall", x: 20, y: 20 };

  it("keeps the placeholder in place when a resize moves the anchor", () => {
    const after = objectsOf({ ...hall, x: 20, y: 30, w: 120, h: 90 });

    expect(containerChange(held, objectsOf(hall), after)).toEqual({ patch: { parent: "hall", x: 40, y: 30 } });
  });

  it("keeps the placeholder in place when a polygon edit moves the anchor", () => {
    const polygon = room("hall", 40, 40, 100, 80, {}, { shape: "poly", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }] });
    const after = objectsOf({ ...polygon, x: 30, props: { ...polygon.props, points: [{ x: 0, y: 0 }, { x: 1, y: 0.5 }, { x: 0, y: 1 }] } });

    expect(containerChange(held, objectsOf(polygon), after)).toEqual({ patch: { parent: "hall", x: 30, y: 20 } });
  });

  it("counts a container both moved and reshaped as reshaped", () => {
    const after = objectsOf({ ...hall, x: 200, y: 300, w: 50 });

    expect(containerChange(held, objectsOf(hall), after)).toEqual({ patch: { parent: "hall", x: -140, y: -240 } });
  });

  it("leaves the placeholder to its parent when the container only moves", () => {
    expect(containerChange(held, objectsOf(hall), objectsOf({ ...hall, x: 70, y: 60 }))).toBeNull();
  });

  it("takes the placeholder along when its room goes", () => {
    expect(containerChange(held, objectsOf(hall), objectsOf())).toEqual({ deleted: true });
  });

  it("releases the placeholder to the world where it is when its frame goes", () => {
    const map = frame("map", 40, 40, 200, 150);

    expect(containerChange({ ...held, parent: "map" }, objectsOf(map), objectsOf())).toEqual({ patch: { parent: "", x: 60, y: 60 } });
  });

  it("does nothing to a world-parented placeholder", () => {
    expect(containerChange({ ...held, parent: "" }, objectsOf(hall), objectsOf())).toBeNull();
  });
});
