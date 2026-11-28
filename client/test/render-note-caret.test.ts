import { describe, expect, it } from "vitest";

import type { NoteObject } from "../src/domain/wire";
import { layout } from "../src/render/layout";
import type { NoteItem } from "../src/render/layout";
import { noteCaretAt } from "../src/render/note-caret";
import { note, objectsOf } from "./domain-fixtures";

const textMeasure = (text: string, size: number): number => text.length * size * 0.5;

function itemOf(object: NoteObject): NoteItem {
  const item = layout(objectsOf(object), textMeasure)[0];

  expect(item?.kind).toBe("note");

  return item as NoteItem;
}

function clickAt(item: NoteItem, object: NoteObject, line: number, after: number): { x: number; y: number } {
  const drawn = item.lines[line]!;
  const advance = drawn.width / drawn.text.length;
  const above = item.lines.slice(0, line).reduce((total, part) => total + part.height, 0);

  return {
    x: object.x + (object.w - item.textWidth) / 2 + (after - 0.25) * advance,
    y: object.y + (object.h - item.textHeight) / 2 + above + drawn.height / 2,
  };
}

describe("note caret mapping", () => {
  it("maps a drawn line and column to the source", () => {
    const object = note("n", 100, 100, { w: 160, h: 80, props: { text: "HP 12\nAC 14", color: "#f2e3bd", size: 14, wrap: true } });
    const item = itemOf(object);

    expect(noteCaretAt(item, object, objectsOf(object), clickAt(item, object, 1, 2))).toBe(8);
  });

  it("skips hidden bold markers", () => {
    const object = note("n", 100, 100, { w: 220, h: 80, props: { text: "Potion **2**\nRope 1", color: "#f2e3bd", size: 14, wrap: true } });
    const item = itemOf(object);

    expect(noteCaretAt(item, object, objectsOf(object), clickAt(item, object, 0, 8))).toBe(10);
  });

  it("subtracts a centered line's offset and uses its heading's advance", () => {
    const object = note("n", 100, 100, { w: 220, h: 120, props: { text: "# ->Stats<-\n## Gear\n->Rope **2**<-", color: "#f2e3bd", size: 14, wrap: true } });
    const item = itemOf(object);
    const at = (line: number, after: number): { x: number; y: number } => {
      const point = clickAt(item, object, line, after);
      return { ...point, x: point.x + (item.lines[line]!.offset ?? 0) };
    };

    expect(noteCaretAt(item, object, objectsOf(object), at(0, 2))).toBe(6);
    expect(noteCaretAt(item, object, objectsOf(object), at(1, 3))).toBe(18);
    expect(noteCaretAt(item, object, objectsOf(object), at(2, 6))).toBe(30);
  });

  it("finds a column on a rotated centered note", () => {
    const object = note("n", 100, 100, { w: 220, h: 120, rot: 90, props: { text: "HP\n->Rope 12<-", color: "#f2e3bd", size: 14, wrap: true } });
    const item = itemOf(object);
    const flat = clickAt(item, object, 1, 4);
    const [dx, dy] = [flat.x + (item.lines[1]!.offset ?? 0) - 210, flat.y - 160];
    const turned = { x: 210 - dy, y: 160 + dx };

    expect(noteCaretAt(item, object, objectsOf(object), turned)).toBe(9);
  });

  it("follows a wrapped continuation", () => {
    const object = note("n", 100, 100, { w: 56, h: 80, props: { text: "The vault door is barred from within", color: "#f2e3bd", size: 14, wrap: true } });
    const item = itemOf(object);

    expect(item.lines.length).toBeGreaterThan(1);
    expect(noteCaretAt(item, object, objectsOf(object), clickAt(item, object, 1, 4))).toBe(item.lines[0]!.text.length + 4);
  });
});
