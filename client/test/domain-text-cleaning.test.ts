import { describe, expect, it } from "vitest";

import { cleanedOffset, cleanedOp, cleanName, cleanText } from "../src/domain/text-cleaning";
import type { BatchOpDraft, MetaOpDraft, NewObject, RevertOpDraft, UpdateOpDraft } from "../src/domain/wire";

describe("cleaned note text and labels", () => {
  it("leaves tabs and line feeds", () => {
    expect(cleanText("a\tb\nc")).toBe("a\tb\nc");
  });

  it("turns a CRLF into one line break", () => {
    expect(cleanText("a\r\nb")).toBe("a\nb");
  });

  it("turns each other CR into a line break", () => {
    expect(cleanText("a\rb\r\rc")).toBe("a\nb\n\nc");
  });

  it("turns a mix of line endings into line breaks", () => {
    expect(cleanText("a\r\nb\rc\nd\r\n\r\ne")).toBe("a\nb\nc\nd\n\ne");
  });

  it.each([["U+000B", "\u000B"], ["U+000C", "\u000C"], ["U+0085", "\u0085"], ["U+2028", "\u2028"], ["U+2029", "\u2029"]])(
    "turns %s into a line break",
    (_name, character) => {
      expect(cleanText(`a${character}b`)).toBe("a\nb");
    },
  );

  it("removes every other control character", () => {
    const kept = new Set([0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x85]);
    const codes = [...Array.from({ length: 0x20 }, (_, code) => code), ...Array.from({ length: 0x21 }, (_, offset) => 0x7f + offset)];
    const refused = codes.filter((code) => !kept.has(code)).map((code) => String.fromCharCode(code));

    expect(refused).toContain("\u0000");
    expect(refused).toContain("\u007F");
    expect(refused).toContain("\u009B");
    expect(cleanText(`A${refused.join("")}B`)).toBe("AB");
  });

  it("leaves other text alone", () => {
    expect(cleanText("Vestry   ​ \u{1F480}")).toBe("Vestry   ​ \u{1F480}");
  });
});

describe("cleaned names", () => {
  it("turns a CRLF into one space", () => {
    expect(cleanName("a\r\nb")).toBe("a b");
  });

  it.each([["tab", "\t"], ["LF", "\n"], ["CR", "\r"], ["VT", "\u000B"], ["FF", "\u000C"], ["NEL", "\u0085"], ["LS", "\u2028"], ["PS", "\u2029"]])(
    "turns a %s into a space",
    (_name, character) => {
      expect(cleanName(`a${character}b`)).toBe("a b");
    },
  );

  it("removes every other control character", () => {
    expect(cleanName("A\u0000\u0007\u001F\u007F\u009BB")).toBe("AB");
  });

  it("keeps surrounding spaces for the trim to take", () => {
    expect(cleanName("\tA\n")).toBe(" A ");
  });
});

describe("cleaned ops", () => {
  const note: NewObject = { id: "n1", kind: "note", x: 0, y: 0, w: 80, h: 40, rot: 0, parent: "", props: { text: "A\u000BB", color: "#fff", size: 16, wrap: true } };

  it("cleans the text of an added note", () => {
    const cleaned = cleanedOp({ type: "add", object: note });

    expect(cleaned).toMatchObject({ object: { props: { text: "A\nB", wrap: true } } });
  });

  it("cleans the label in an update's props", () => {
    const update: UpdateOpDraft = { type: "update", id: "r1", kind: "room", patch: { props: { shape: "rect", label: "Hall\u2029Two\u0000", color: "#fff" } } };

    expect(cleanedOp(update)).toMatchObject({ patch: { props: { label: "Hall\nTwo" } } });
  });

  it("leaves an update without props alone", () => {
    const update: UpdateOpDraft = { type: "update", id: "r1", kind: "room", patch: { x: 3 } };

    expect(cleanedOp(update)).toEqual(update);
  });

  it("cleans each op of a batch", () => {
    const batch: BatchOpDraft = { type: "batch", ops: [{ type: "add", object: note }, { type: "delete", id: "x" }] };

    expect(cleanedOp(batch)).toMatchObject({ ops: [{ object: { props: { text: "A\nB" } } }, { type: "delete", id: "x" }] });
  });

  it("cleans a chamber name as a name", () => {
    const meta: MetaOpDraft = { type: "meta", patch: { name: "The\u000BCrypt" } };

    expect(cleanedOp(meta)).toEqual({ type: "meta", patch: { name: "The Crypt" } });
  });

  it("leaves a revert alone", () => {
    const revert: RevertOpDraft = { type: "revert", seq: 4 };

    expect(cleanedOp(revert)).toEqual(revert);
  });

  it("does not change the op it was given", () => {
    cleanedOp({ type: "add", object: note });

    expect((note.props as { text: string }).text).toBe("A\u000BB");
  });
});

describe("cleaned offsets", () => {
  it("moves a caret past removed characters back", () => {
    expect(cleanedOffset("A\u0000B\u0007C", 4, cleanText)).toBe(2);
  });

  it("keeps a caret after a CRLF turned into one break", () => {
    expect(cleanedOffset("A\r\nB", 3, cleanText)).toBe(2);
  });

  it("keeps a dropped selection over the same text", () => {
    const dropped = "x\u0000yz\u000B";

    expect([1, 4].map((offset) => cleanedOffset(dropped, offset, cleanName))).toEqual([1, 3]);
  });

  it("leaves a caret in clean text where it is", () => {
    expect(cleanedOffset("abc", 2, cleanText)).toBe(2);
  });
});
