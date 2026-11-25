import { describe, expect, it } from "vitest";

import { droppedImageAdd, issuedImageAdd, pastedImageAdd } from "../src/domain/image-add";
import { note, objectsOf, room } from "./domain-fixtures";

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
