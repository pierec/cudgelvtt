// Laying out a note's text: monospace columns, every space kept, and the light markup of [OBJ-9e] to [OBJ-9l].

import { LINE_HEIGHT_RATIO } from "./style";

export type BoldRange = [number, number];

export type HeadingLevel = 1 | 2;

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

// One source line with its markers removed: the drawn characters, their source positions, and which are bold.
interface ParsedLine {
  rule: boolean;
  level: HeadingLevel | 0;
  centered: boolean;
  text: string;
  offsets: number[];
  bold: boolean[];
}

export const HEADING_RATIOS: Record<HeadingLevel, number> = { 1: 1.5, 2: 1.2 };

const TAB_STOP = 4;
const BOLD_MARKER = "**";
const ESCAPED_BOLD = "\\**";
const HEADING = /^(#{1,2}) /;
const CENTER_OPEN = "->";
const CENTER_CLOSE = "<-";
const RULE = /^-{3,} *$/;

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

function parseLine(source: string): ParsedLine {
  if (RULE.test(source)) {
    return { rule: true, level: 0, centered: false, text: "", offsets: [], bold: [] };
  }

  const escaped = source.startsWith("\\") && (RULE.test(source.slice(1)) || HEADING.test(source.slice(1)));
  if (escaped) {
    return { rule: false, level: 0, centered: false, ...shifted(expandTabs(parseInline(source.slice(1))), 1) };
  }

  const hashes = HEADING.exec(source)?.[1];
  if (hashes) {
    const prefix = hashes.length + 1;
    return { rule: false, level: hashes.length as HeadingLevel, ...shifted(parseBody(source.slice(prefix)), prefix) };
  }

  return { rule: false, level: 0, ...parseBody(source) };
}

type ParsedBody = Pick<ParsedLine, "centered" | "text" | "offsets" | "bold">;

// A body opening with `->` and closing with `<-`, apart from trailing spaces, is centered, its spaces just inside
// the markers dropped; a `\` before the `->` keeps both markers as written.
function parseBody(source: string): ParsedBody {
  if (source.startsWith("\\") && centeredSpan(source.slice(1))) {
    return { centered: false, ...shifted(expandTabs(parseInline(source.slice(1))), 1) };
  }

  const span = centeredSpan(source);
  if (span) {
    const [from, to] = span;
    return { centered: true, ...shifted(expandTabs(parseInline(source.slice(from, to))), from) };
  }

  return { centered: false, ...expandTabs(parseInline(source)) };
}

function centeredSpan(source: string): [number, number] | undefined {
  const trimmed = source.replace(/ +$/, "");
  const open = CENTER_OPEN.length;
  const close = trimmed.length - CENTER_CLOSE.length;

  if (!trimmed.startsWith(CENTER_OPEN) || !trimmed.endsWith(CENTER_CLOSE) || close < open) {
    return undefined;
  }

  let from = open;
  let to = close;
  while (from < to && source.charAt(from) === " ") {
    from += 1;
  }
  while (to > from && source.charAt(to - 1) === " ") {
    to -= 1;
  }

  return [from, to];
}

function shifted<T extends { offsets: number[] }>(parsed: T, by: number): T {
  return { ...parsed, offsets: parsed.offsets.map((offset) => offset + by) };
}

// `**` pairs with the next unescaped `**` on its line around at least one character; `\**` is a literal `**`.
function parseInline(source: string): Pick<ParsedLine, "text" | "offsets" | "bold"> {
  let text = "";
  const offsets: number[] = [];
  const bold: boolean[] = [];

  const append = (chunk: string, at: number, isBold: boolean): void => {
    text += chunk;
    offsets.push(...repeated(at, chunk.length));
    bold.push(...flags(chunk, isBold));
  };

  let at = 0;
  while (at < source.length) {
    if (source.startsWith(ESCAPED_BOLD, at)) {
      append(BOLD_MARKER, at, false);
      at += ESCAPED_BOLD.length;
    } else if (source.startsWith(BOLD_MARKER, at)) {
      const from = at + BOLD_MARKER.length;
      const close = closingMarker(source, from);

      if (close > from) {
        append(unescaped(source.slice(from, close)), from, true);
        at = close + BOLD_MARKER.length;
      } else {
        append(BOLD_MARKER, at, false);
        at = from;
      }
    } else {
      append(source.charAt(at), at, false);
      at += 1;
    }
  }

  return { text, offsets, bold };
}

function closingMarker(source: string, from: number): number {
  let at = from;

  while (at < source.length) {
    if (source.startsWith(ESCAPED_BOLD, at)) {
      at += ESCAPED_BOLD.length;
    } else if (source.startsWith(BOLD_MARKER, at)) {
      return at;
    } else {
      at += 1;
    }
  }

  return -1;
}

function flags(chunk: string, isBold: boolean): boolean[] {
  return new Array<boolean>(chunk.length).fill(isBold);
}

function repeated(value: number, length: number): number[] {
  return new Array<number>(length).fill(value);
}

function unescaped(source: string): string {
  return source.split(ESCAPED_BOLD).join(BOLD_MARKER);
}

function expandTabs(parsed: Pick<ParsedLine, "text" | "offsets" | "bold">): Pick<ParsedLine, "text" | "offsets" | "bold"> {
  let text = "";
  const offsets: number[] = [];
  const bold: boolean[] = [];

  for (let index = 0; index < parsed.text.length; index += 1) {
    const char = parsed.text.charAt(index);
    const chunk = char === "\t" ? " ".repeat(TAB_STOP - (text.length % TAB_STOP)) : char;

    text += chunk;
    offsets.push(...repeated(parsed.offsets[index] ?? index, chunk.length));
    bold.push(...flags(chunk, parsed.bold[index] ?? false));
  }

  return { text, offsets, bold };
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

function boldRanges(bold: readonly boolean[]): BoldRange[] {
  const ranges: BoldRange[] = [];

  bold.forEach((isBold, index) => {
    const last = ranges.at(-1);

    if (isBold && last && last[1] === index) {
      last[1] = index + 1;
    } else if (isBold) {
      ranges.push([index, index + 1]);
    }
  });

  return ranges;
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
