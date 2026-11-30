import { describe, expect, it } from "vitest";

import { labelContains } from "../src/domain/geometry";
import { HEADING_RATIOS } from "../src/domain/markup";
import { layoutLabelText } from "../src/render/label-text";
import { layout } from "../src/render/layout";
import type { FrameItem, ImageItem, LineItem, OutlinedItem, RenderItem } from "../src/render/layout";
import { FRAME_LABEL_INSET_RATIO, FRAME_LABEL_SIZE, LINE_HEIGHT_RATIO, POI_LABEL_SIZE, ROOM_LABEL_SIZE } from "../src/render/style";
import { frame, line, objectsOf, poi, room } from "./domain-fixtures";

const textMeasure = (text: string, size: number, face?: "mono" | "bold"): number => text.length * size * (face === "bold" ? 0.6 : 0.5);
const measure = (text: string, size: number, bold: boolean): number => textMeasure(text, size, bold ? "bold" : undefined);

function only<T extends RenderItem>(items: RenderItem[]): T {
  expect(items).toHaveLength(1);
  return items[0] as T;
}

describe("laying out a label's text", () => {
  it("keeps a plain single line exactly its size high and as wide as measured", () => {
    const block = layoutLabelText("Hall of kings", 10, measure);

    expect(block.height).toBeCloseTo(10);
    expect(block.width).toBe(measure("Hall of kings", 10, false));
    expect(block.lines).toEqual([{ text: "Hall of kings", x: 0, y: expect.closeTo(5) as number, size: 10, width: block.width }]);
  });

  it("draws a heading bold and larger, without its prefix", () => {
    const [heading] = layoutLabelText("## King's Road", 10, measure).lines;

    expect(heading).toMatchObject({ text: "King's Road", size: 10 * HEADING_RATIOS[2], heading: true, level: 2, bold: [[0, 11]] });
    expect(heading?.width).toBe(measure("King's Road", 12, true));
  });

  it("splits a line into weight runs, measured one after another", () => {
    const [mixed] = layoutLabelText("a **big** cave", 10, measure).lines;

    expect(mixed?.text).toBe("a big cave");
    expect(mixed?.bold).toEqual([[2, 5]]);
    expect(mixed?.runs).toEqual([
      { text: "a ", x: 0, bold: false },
      { text: "big", x: 10, bold: true },
      { text: " cave", x: 28, bold: false },
    ]);
    expect(mixed?.width).toBe(53);
  });

  it("stacks lines a line height apart and spans a rule across the widest", () => {
    const block = layoutLabelText("# Vestry\n---\nlocked from within", 10, measure);
    const [title, rule, detail] = block.lines;
    const slots = [15, 10, 10].map((size) => size * LINE_HEIGHT_RATIO);

    expect(rule).toMatchObject({ rule: true, text: "", width: measure("locked from within", 10, false) });
    expect(block.width).toBe(rule?.width);
    expect(title?.y).toBeCloseTo(7.5);
    expect(rule?.y).toBeCloseTo(slots[0]! - 15 * 0.125 + slots[1]! / 2);
    expect(detail?.y).toBeCloseTo(block.height - 5);
    expect(block.height).toBeCloseTo(slots.reduce((sum, slot) => sum + slot, 0) - 15 * 0.125 - 10 * 0.125);
  });

  it("keeps escaped markers as written", () => {
    expect(layoutLabelText("\\## 2\nx \\**y**", 10, measure).lines.map((line) => line.text)).toEqual(["## 2", "x **y**"]);
  });

  it("expands tabs after removing markers", () => {
    expect(layoutLabelText("**ab**\tc", 10, measure).lines[0]?.text).toBe("ab  c");
  });
});

describe("placing a label block", () => {
  it("centers a room's block on its anchor and is hit across it", () => {
    const item = only<OutlinedItem>(layout(objectsOf(room("r", 0, 0, 100, 100, {}, { label: "## Vestry\n---\nlocked" })), textMeasure));
    const label = item.label!;

    expect(label).toMatchObject({ text: "Vestry\n\nlocked", x: 50, size: ROOM_LABEL_SIZE });
    expect(label.y).toBeCloseTo(50);
    expect(label.lines[0]?.y).toBeCloseTo(50 - label.height / 2 + label.lines[0]!.size / 2);
    expect(labelContains(label, { x: 50, y: 50 + label.height / 2 - 0.01 })).toBe(true);
    expect(labelContains(label, { x: 50, y: 50 + label.height / 2 + 0.01 })).toBe(false);
  });

  it("hangs a POI's block from where its single line would sit", () => {
    const plain = only<OutlinedItem>(layout(objectsOf(poi("p", 10, 20, {}, { label: "Door" })), textMeasure)).label!;
    const block = only<OutlinedItem>(layout(objectsOf(poi("p", 10, 20, {}, { label: "# Door\n---\nlocked" })), textMeasure)).label!;

    expect(block.y - block.height / 2).toBeCloseTo(plain.y - POI_LABEL_SIZE / 2);
    expect(block.lines.at(-1)?.y).toBeGreaterThan(plain.y);
  });

  it("hangs an image's block below its box", () => {
    const image = { id: "i", kind: "image", parent: "", x: 0, y: 0, w: 40, h: 30, rot: 0, z: 1, props: { file: "a.png", natural_w: 4, natural_h: 3, label: "# Map\nfound" } } as const;
    const label = only<ImageItem>(layout(objectsOf(image), textMeasure)).label!;

    expect(label.y - label.height / 2).toBeGreaterThan(30);
    expect(label.lines.map((each) => each.x)).toEqual([20, 20]);
  });

  it("sets a frame's first line on its top edge, the block starting at its inset", () => {
    const item = only<FrameItem>(layout(objectsOf(frame("f", 0, 0, 200, 100, {}, { label: "## Act II\n---\nthe descent" })), textMeasure));
    const label = item.label!;

    expect(label.lines[0]?.y).toBeCloseTo(0);
    expect(label.x - label.width / 2).toBeCloseTo(FRAME_LABEL_SIZE * FRAME_LABEL_INSET_RATIO);
    expect(label.lines.every((each) => each.x === label.x)).toBe(true);
  });

  it("centers a line's block on its middle", () => {
    const item = only<LineItem>(
      layout(objectsOf(line("l", 0, 0, [{ dx: 0, dy: 0 }, { dx: 100, dy: 0 }], { props: { weight: "fine", dash: "solid", color: "#000", label: "Road\n---\n3w", points: [{ dx: 0, dy: 0 }, { dx: 100, dy: 0 }] } })), textMeasure),
    );

    expect(item.label?.x).toBe(50);
    expect(item.label?.y).toBeCloseTo(0);
  });
});
