// Laying out a note's text: monospace columns, every space kept, and the light markup of [OBJ-9e] to [OBJ-9l].

import { boldRanges, HEADING_RATIOS, parseLine } from "../domain/markup";
import type { BoldRange, HeadingLevel, ParsedLine } from "../domain/markup";
import { LINE_HEIGHT_RATIO } from "./style";

export type { BoldRange, HeadingLevel } from "../domain/markup";

export interface NoteLine {
  text: string;
  width: number;
  height: number;
  heading?: true;
  // 1 for `# `, the larger heading, 2 for `## `; set on every heading line.
  level?: HeadingLevel;
  rule?: true;
  // A `->…<-` line, drawn `offset` from the text's left edge so its visible text sits in the middle.
  centered?: true;
  offset?: number;
  bold?: BoldRange[];
}

// A stretch of a line drawn in one weight, `x` from the line's start.
export interface WeightRun {
  text: string;
  x: number;
  bold: boolean;
}

export interface NoteTextLayout {
  size: number;
  wrap: boolean;
  textWidth: number;
  // The width one column takes at a font size.
  advance: (size: number) => number;
}

export function headingSize(size: number, level: HeadingLevel): number {
  return size * HEADING_RATIOS[level];
}

export function lineSize(size: number, line: Pick<NoteLine, "level">): number {
  return line.level ? headingSize(size, line.level) : size;
}

export function layoutNoteText(text: string, options: NoteTextLayout): NoteLine[] {
  if (text === "") {
    return [];
  }

  return text.split("\n").flatMap((source) => layoutLine(parseLine(source), options).map((laid) => laid.line));
}

interface LaidOutLine {
  line: NoteLine;
  from: number;
}

function layoutLine(parsed: ParsedLine, options: NoteTextLayout): LaidOutLine[] {
  const size = parsed.level ? headingSize(options.size, parsed.level) : options.size;
  const height = size * LINE_HEIGHT_RATIO;

  if (parsed.rule) {
    return [{ line: { text: "", width: options.textWidth, height, rule: true }, from: 0 }];
  }

  const advance = options.advance(size);
  const columns = options.wrap ? Math.max(1, Math.floor(options.textWidth / advance + 1e-9)) : Infinity;

  return breaks(parsed.text, columns).map(([from, to]) => {
    const line: NoteLine = { text: parsed.text.slice(from, to), width: Math.min(to - from, columns) * advance, height };
    const bold = boldRanges(parsed.bold.slice(from, to));

    if (parsed.level) {
      line.heading = true;
      line.level = parsed.level;
    }
    if (parsed.centered) {
      line.centered = true;
      line.offset = centeredOffset(parsed.text.slice(from, to), advance, options.textWidth);
    }
    if (bold.length > 0) {
      line.bold = bold;
    }

    return { line, from };
  });
}

// Centered on its visible text, trailing spaces left out; a line wider than the box starts at its left edge, like
// any other overflow.
function centeredOffset(text: string, advance: number, textWidth: number): number {
  const visible = text.replace(/ +$/, "").length * advance;

  return Math.max(0, (textWidth - visible) / 2);
}

// The source offset under a drawn line and column, counting hidden markers, expanded tabs and wrapped lines.
export function noteCaretOffset(text: string, options: NoteTextLayout, at: { line: number; column: number }): number {
  let drawn = 0;
  let base = 0;

  for (const source of text.split("\n")) {
    const parsed = parseLine(source);

    for (const laid of layoutLine(parsed, options)) {
      if (drawn === at.line) {
        const column = Math.max(0, Math.min(Math.floor(at.column), laid.line.text.length));
        if (column === 0) {
          return base + (parsed.offsets[laid.from] ?? source.length);
        }

        return base + (parsed.offsets[laid.from + column - 1] ?? source.length - 1) + 1;
      }

      drawn += 1;
    }

    base += source.length + 1;
  }

  return text.length;
}

// After the last space that fits, or between characters when no space fits ([OBJ-9c]); spaces at a break hang at
// the end of the line it ends, as in the editor.
function breaks(text: string, columns: number): [number, number][] {
  const spans: [number, number][] = [];
  let start = 0;

  while (text.length - start > columns) {
    const space = text.lastIndexOf(" ", start + columns - 1);
    const end = hangingSpacesEnd(text, space >= start ? space + 1 : start + columns);

    spans.push([start, end]);
    start = end;

    if (start === text.length) {
      return spans;
    }
  }

  spans.push([start, text.length]);

  return spans;
}

function hangingSpacesEnd(text: string, from: number): number {
  let end = from;
  while (text.charAt(end) === " ") {
    end += 1;
  }

  return end;
}

// Each run starts at its own column, `advance` wide each, so a bold face cannot shift the columns after it.
export function weightRuns(line: NoteLine, advance: number): WeightRun[] {
  const runs: WeightRun[] = [];
  const push = (from: number, to: number, bold: boolean): void => {
    runs.push({ text: line.text.slice(from, to), x: from * advance, bold });
  };

  let at = 0;
  for (const [from, to] of line.bold ?? []) {
    if (from > at) {
      push(at, from, false);
    }
    push(from, to, true);
    at = to;
  }

  if (at < line.text.length) {
    push(at, line.text.length, false);
  }

  return runs;
}
