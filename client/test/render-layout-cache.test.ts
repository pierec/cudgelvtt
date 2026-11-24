import { describe, expect, it } from "vitest";

import { createLayout, layout } from "../src/render/layout";
import type { TextMeasure } from "../src/render/layout";
import { line, note, objectsOf, poi, room } from "./domain-fixtures";

const textMeasure: TextMeasure = (text, size) => text.length * size * 0.5;

function board() {
  return objectsOf(
    room("r", 0, 0, 100, 100, { z: 1 }, { label: "Hall" }),
    room("s", 200, 0, 100, 100, { z: 2 }),
    poi("p", 10, 10, { w: 20, h: 20, parent: "r", z: 3 }),
    note("n", 400, 0, { z: 4, props: { ...note("n", 0, 0).props, text: "# Lead\nNorth **stair**", wrap: true } }),
    line("l", 50, 50, [{ object: "r" }, { object: "s" }], { z: 5 }),
  );
}

function byId(items: ReturnType<typeof layout>) {
  return new Map(items.map((item) => [item.id, item]));
}

describe("a layout that reuses render items", () => {
  it("lays out as layout does", () => {
    const objects = board();

    expect(createLayout(textMeasure)(objects, 2)).toEqual(layout(objects, textMeasure, 2));
  });

  it("reuses the item of an object nothing changed", () => {
    const lay = createLayout(textMeasure);
    const objects = board();
    const first = byId(lay(objects));
    const again = byId(lay(new Map(objects)));

    for (const [id, item] of first) {
      expect(again.get(id)).toBe(item);
    }
  });

  it("lays out again a moved object, its contents and the lines attached to it", () => {
    const lay = createLayout(textMeasure);
    const objects = board();
    const first = byId(lay(objects));

    objects.set("r", { ...objects.get("r")!, x: 30 } as never);
    const moved = byId(lay(objects));

    expect(moved.get("r")).not.toBe(first.get("r"));
    expect(moved.get("p")).not.toBe(first.get("p"));
    expect(moved.get("l")).not.toBe(first.get("l"));
    expect(moved.get("s")).toBe(first.get("s"));
    expect(moved.get("n")).toBe(first.get("n"));
    expect([...moved.values()]).toEqual(layout(objects, textMeasure));
  });

  it("lays out again only what a scale sizes when the scale changes", () => {
    const lay = createLayout(textMeasure);
    const objects = board();
    const first = byId(lay(objects, 4));
    const zoomed = byId(lay(objects, 2));

    expect(zoomed.get("l")).not.toBe(first.get("l"));
    expect(zoomed.get("p")).not.toBe(first.get("p"));
    expect(zoomed.get("r")).toBe(first.get("r"));
    expect(zoomed.get("n")).toBe(first.get("n"));
    expect([...zoomed.values()]).toEqual(layout(objects, textMeasure, 2));
  });

  it("lays out everything again once the fonts measure differently", () => {
    let width = 0.5;
    const changing: TextMeasure = (text, size) => text.length * size * width;
    const lay = createLayout(changing);
    const objects = board();
    const first = byId(lay(objects));

    width = 0.6;
    const remeasured = lay(objects);

    for (const item of remeasured) {
      expect(item).not.toBe(first.get(item.id));
    }
    expect(remeasured).toEqual(layout(objects, changing));
  });

  it("drops a removed object", () => {
    const lay = createLayout(textMeasure);
    const objects = board();
    lay(objects);
    objects.delete("n");

    expect(lay(objects).map((item) => item.id)).not.toContain("n");
  });
});
