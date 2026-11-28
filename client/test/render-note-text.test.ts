import { describe, expect, it } from "vitest";

import { layoutNoteText, noteCaretOffset, weightRuns } from "../src/render/note-text";
import type { NoteLine } from "../src/render/note-text";

const options = { size: 10, wrap: true, textWidth: 1000, advance: (size: number): number => size / 2 };

function lines(text: string, extra: Partial<typeof options> = {}): NoteLine[] {
  return layoutNoteText(text, { ...options, ...extra });
}

function texts(text: string, extra: Partial<typeof options> = {}): string[] {
  return lines(text, extra).map((line) => line.text);
}

describe("note text", () => {
  it("keeps runs of spaces and gives every character one column", () => {
    expect(lines("HP   12")).toEqual([{ text: "HP   12", width: 35, height: 12.5 }]);
  });

  it("advances a tab to the next multiple of four columns", () => {
    expect(texts("ab\tc")).toEqual(["ab  c"]);
    expect(texts("abcd\te")).toEqual(["abcd    e"]);
    expect(texts("**ab**\tc")).toEqual(["ab  c"]);
  });

  it("wraps after the last space that fits and keeps every space", () => {
    const wrapped = lines("a  b  c  d  e", { textWidth: 25 });

    expect(wrapped.length).toBeGreaterThan(1);
    expect(wrapped.map((line) => line.text).join("")).toBe("a  b  c  d  e");
    expect(wrapped.every((line) => line.width <= 25 && line.text.trimEnd().length <= 5)).toBe(true);
  });

  it("hangs the spaces after a word that fills the line", () => {
    expect(lines("abcd efgh", { textWidth: 20 })).toEqual([
      { text: "abcd ", width: 20, height: 12.5 },
      { text: "efgh", width: 20, height: 12.5 },
    ]);
    expect(texts("abcd   efgh", { textWidth: 20 })).toEqual(["abcd   ", "efgh"]);
    expect(texts("ab   cd", { textWidth: 15 })).toEqual(["ab   ", "cd"]);
    expect(texts("abcd   ", { textWidth: 20 })).toEqual(["abcd   "]);
  });

  it("breaks a word wider than the box between characters", () => {
    expect(texts("ab abcdefgh", { textWidth: 20 })).toEqual(["ab ", "abcd", "efgh"]);
  });

  it("breaks only at line breaks when wrap is off", () => {
    expect(texts("the quick brown fox\nover", { textWidth: 20, wrap: false })).toEqual(["the quick brown fox", "over"]);
  });

  it("draws one hash and a space as the larger heading, two as the smaller", () => {
    expect(lines("# Stats")).toEqual([{ text: "Stats", width: 37.5, height: 18.75, heading: true, level: 1 }]);
    expect(lines("## Stats")).toEqual([{ text: "Stats", width: 30, height: 15, heading: true, level: 2 }]);
  });

  it("draws three hashes as written", () => {
    expect(lines("### Stats")).toEqual([{ text: "### Stats", width: 45, height: 12.5 }]);
  });

  it("centers a line between arrows without the markers", () => {
    expect(lines("->Stats<-", { textWidth: 100 })).toEqual([{ text: "Stats", width: 25, height: 12.5, centered: true, offset: 37.5 }]);
    expect(texts("->  Stats  <-   ")).toEqual(["Stats"]);
    expect(lines("-><-", { textWidth: 100 })).toEqual([{ text: "", width: 0, height: 12.5, centered: true, offset: 50 }]);
  });

  it("centers a heading's text after its prefix", () => {
    expect(lines("# ->Stats<-", { textWidth: 100 })).toEqual([{ text: "Stats", width: 37.5, height: 18.75, heading: true, level: 1, centered: true, offset: 31.25 }]);
    expect(lines("-># Stats<-", { textWidth: 100 })).toEqual([{ text: "# Stats", width: 35, height: 12.5, centered: true, offset: 32.5 }]);
  });

  it("keeps bold inside a centered line", () => {
    expect(lines("->HP **12**<-")[0]?.bold).toEqual([[3, 5]]);
  });

  it("centers each wrapped continuation on its visible text", () => {
    const wrapped = lines("->aaaa bb<-", { textWidth: 25 });

    expect(wrapped.map((line) => [line.text, line.offset])).toEqual([["aaaa ", 2.5], ["bb", 7.5]]);
  });

  it("starts an unwrapped centered line wider than the box at its left edge", () => {
    expect(lines("->aaaaaaaa<-", { textWidth: 20, wrap: false })[0]?.offset).toBe(0);
  });

  it("draws arrows that do not pair as written", () => {
    expect(texts("->Stats")).toEqual(["->Stats"]);
    expect(texts("Stats<-")).toEqual(["Stats<-"]);
    expect(texts("\\->Stats<-")).toEqual(["->Stats<-"]);
    expect(lines("\\->Stats<-")[0]?.centered).toBeUndefined();
  });

  it("keeps tabs just inside the markers", () => {
    expect(texts("->\tab<-")).toEqual(["    ab"]);
    expect(texts("->a\tb<-")).toEqual(["a   b"]);
  });

  it("does not pair bold across a marker", () => {
    const [line] = lines("**a ->b** c<-");

    expect(line?.centered).toBeUndefined();
    expect(line?.text).toBe("a ->b c<-");
  });

  it("maps a column in a centered line to its source", () => {
    expect(noteCaretOffset("->HP 12<-", options, { line: 0, column: 3 })).toBe(5);
    expect(noteCaretOffset("## -> HP <-", options, { line: 0, column: 0 })).toBe(6);
  });

  it("keeps a heading's continuations headings", () => {
    const wrapped = lines("# aaaa bbbb", { textWidth: 40 });

    expect(wrapped.length).toBe(2);
    expect(wrapped.every((line) => line.heading)).toBe(true);
  });

  it("draws other hashes as written", () => {
    expect(lines("#3 sword")).toEqual([{ text: "#3 sword", width: 40, height: 12.5 }]);
    expect(texts("#### Stats")).toEqual(["#### Stats"]);
  });

  it("draws text between double asterisks bold without the markers", () => {
    expect(lines("HP **12** of 20")).toEqual([{ text: "HP 12 of 20", width: 55, height: 12.5, bold: [[3, 5]] }]);
  });

  it("splits bold ranges across a wrap", () => {
    const wrapped = lines("**aaa bbb**", { textWidth: 20 });

    expect(wrapped.map((line) => line.bold)).toEqual([[[0, 4]], [[0, 3]]]);
  });

  it("draws an unclosed or empty double asterisk as written", () => {
    expect(lines("HP **12")).toEqual([{ text: "HP **12", width: 35, height: 12.5 }]);
    expect(texts("****")).toEqual(["****"]);
  });

  it("draws a line of three or more dashes as a rule across the text width", () => {
    expect(lines("---  ", { textWidth: 80 })).toEqual([{ text: "", width: 80, height: 12.5, rule: true }]);
    expect(texts("--")).toEqual(["--"]);
    expect(texts("|---|---|")).toEqual(["|---|---|"]);
    expect(texts(" ---")).toEqual([" ---"]);
  });

  it("keeps an escaped marker as written without the backslash", () => {
    expect(lines("\\# Stats")).toEqual([{ text: "# Stats", width: 35, height: 12.5 }]);
    expect(lines("HP \\**12**")).toEqual([{ text: "HP **12**", width: 45, height: 12.5 }]);
    expect(texts("\\---")).toEqual(["---"]);
    expect(texts("C:\\temp")).toEqual(["C:\\temp"]);
    expect(texts("\\#3")).toEqual(["\\#3"]);
  });

  it("interprets nothing else", () => {
    const source = "<img src=x onerror=window.pwned=1> *it* _it_ [a](b) - item | a | b |";

    expect(lines(source)).toEqual([{ text: source, width: source.length * 5, height: 12.5 }]);
  });

  it("keeps an empty line and has no lines for empty text", () => {
    expect(texts("ab\n\ncd")).toEqual(["ab", "", "cd"]);
    expect(lines("")).toEqual([]);
  });

  it("maps drawn lines back to their source positions", () => {
    expect(noteCaretOffset("HP 12\nAC 14", options, { line: 1, column: 2 })).toBe(8);
    expect(noteCaretOffset("# Inventory\nRope 1", options, { line: 0, column: 2 })).toBe(4);
    expect(noteCaretOffset("Potion **2**\nRope 1", options, { line: 0, column: 8 })).toBe(10);
    expect(noteCaretOffset("ab\tc", options, { line: 0, column: 3 })).toBe(3);
    expect(noteCaretOffset("ab\tc", options, { line: 0, column: 5 })).toBe(4);
  });

  it("maps wrapped continuation lines back to their source positions", () => {
    const wrapped = { ...options, textWidth: 20 };

    expect(lines("abcd efgh", wrapped).map((line) => line.text)).toEqual(["abcd ", "efgh"]);
    expect(noteCaretOffset("abcd efgh", wrapped, { line: 1, column: 0 })).toBe(5);
    expect(noteCaretOffset("abcd efgh", wrapped, { line: 1, column: 4 })).toBe(9);
  });

  it("starts each weight run at its own column, hanging spaces aside", () => {
    const [line] = lines("a**b**cd ef", { textWidth: 20 });

    expect(line).toEqual({ text: "abcd ", width: 20, height: 12.5, bold: [[1, 2]] });
    expect(weightRuns(line!, 5)).toEqual([
      { text: "a", x: 0, bold: false },
      { text: "b", x: 5, bold: true },
      { text: "cd ", x: 10, bold: false },
    ]);
  });
});
