// Laying out a note's text: monospace columns, every space kept, and the light markup of [OBJ-9e] to [OBJ-9l].

import { LINE_HEIGHT_RATIO } from "./style";

export type BoldRange = [number, number];

export interface NoteLine {
  text: string;
  width: number;
  height: number;
  heading?: true;
  rule?: true;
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

// One source line with its markers removed: the drawn characters, and which of them are bold.
interface ParsedLine {
  rule: boolean;
  heading: boolean;
  text: string;
  bold: boolean[];
}

export const HEADING_RATIO = 1.3;

const TAB_STOP = 4;
const BOLD_MARKER = "**";
const ESCAPED_BOLD = "\\**";
const HEADING = /^#{1,3} /;
const RULE = /^-{3,} *$/;

export function headingSize(size: number): number {
  return size * HEADING_RATIO;
}

export function layoutNoteText(text: string, options: NoteTextLayout): NoteLine[] {
  if (text === "") {
    return [];
  }

  return text.split("\n").flatMap((source) => layoutLine(parseLine(source), options));
}

function parseLine(source: string): ParsedLine {
  if (RULE.test(source)) {
    return { rule: true, heading: false, text: "", bold: [] };
  }

  const escaped = source.startsWith("\\") && (RULE.test(source.slice(1)) || HEADING.test(source.slice(1)));
  if (escaped) {
    return { rule: false, heading: false, ...expandTabs(parseInline(source.slice(1))) };
  }

  const prefix = HEADING.exec(source)?.[0];
  if (prefix) {
    return { rule: false, heading: true, ...expandTabs(parseInline(source.slice(prefix.length))) };
  }

  return { rule: false, heading: false, ...expandTabs(parseInline(source)) };
}

// `**` pairs with the next unescaped `**` on its line around at least one character; `\**` is a literal `**`.
function parseInline(source: string): { text: string; bold: boolean[] } {
  let text = "";
  const bold: boolean[] = [];

  const append = (chunk: string, isBold: boolean): void => {
    text += chunk;
    bold.push(...flags(chunk, isBold));
  };

  let at = 0;
  while (at < source.length) {
    if (source.startsWith(ESCAPED_BOLD, at)) {
      append(BOLD_MARKER, false);
      at += ESCAPED_BOLD.length;
    } else if (source.startsWith(BOLD_MARKER, at)) {
      const from = at + BOLD_MARKER.length;
      const close = closingMarker(source, from);

      if (close > from) {
        append(unescaped(source.slice(from, close)), true);
        at = close + BOLD_MARKER.length;
      } else {
        append(BOLD_MARKER, false);
        at = from;
      }
    } else {
      append(source.charAt(at), false);
      at += 1;
    }
  }

  return { text, bold };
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

function unescaped(source: string): string {
  return source.split(ESCAPED_BOLD).join(BOLD_MARKER);
}

function expandTabs(parsed: { text: string; bold: boolean[] }): { text: string; bold: boolean[] } {
  let text = "";
  const bold: boolean[] = [];

  for (let index = 0; index < parsed.text.length; index += 1) {
    const char = parsed.text.charAt(index);
    const chunk = char === "\t" ? " ".repeat(TAB_STOP - (text.length % TAB_STOP)) : char;

    text += chunk;
    bold.push(...flags(chunk, parsed.bold[index] ?? false));
  }

  return { text, bold };
}

function layoutLine(parsed: ParsedLine, options: NoteTextLayout): NoteLine[] {
  const size = parsed.heading ? headingSize(options.size) : options.size;
  const height = size * LINE_HEIGHT_RATIO;

  if (parsed.rule) {
    return [{ text: "", width: options.textWidth, height, rule: true }];
  }

  const advance = options.advance(size);
  const columns = options.wrap ? Math.max(1, Math.floor(options.textWidth / advance + 1e-9)) : Infinity;

  return breaks(parsed.text, columns).map(([from, to]) => {
    const line: NoteLine = { text: parsed.text.slice(from, to), width: Math.min(to - from, columns) * advance, height };
    const bold = boldRanges(parsed.bold.slice(from, to));

    if (parsed.heading) {
      line.heading = true;
    }
    if (bold.length > 0) {
      line.bold = bold;
    }

    return line;
  });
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
