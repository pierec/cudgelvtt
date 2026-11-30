// Laying out a label's text: the light markup of note text ([OBJ-9f] to [OBJ-9j]) set as a block of lines, broken only
// where typed, each centered on the block and measured in the label's proportional font. Headings scale from the
// label's size; a rule spans the widest line.

import { boldRanges, HEADING_RATIOS, parseLine } from "../domain/markup";
import type { BoldRange, HeadingLevel, ParsedLine } from "../domain/markup";
import { LINE_HEIGHT_RATIO } from "./style";

export type LabelMeasure = (text: string, size: number, bold: boolean) => number;

// A stretch of a line drawn in one weight, `x` from the line's left end.
export interface LabelRun {
  text: string;
  x: number;
  bold: boolean;
}

// `x` is the line's middle from the block's middle and `y` its middle from the block's top; a line of mixed weights
// also carries its runs.
export interface LabelLine {
  text: string;
  x: number;
  y: number;
  size: number;
  width: number;
  heading?: true;
  level?: HeadingLevel;
  bold?: BoldRange[];
  runs?: LabelRun[];
  rule?: true;
}

// The block runs from the top of its first line's glyphs to the bottom of its last line's, so a single line is
// exactly its size high.
export interface LabelBlock {
  lines: LabelLine[];
  width: number;
  height: number;
}

export function layoutLabelText(text: string, size: number, measure: LabelMeasure): LabelBlock {
  const lines = text.split("\n").map((source) => labelLine(parseLine(source), size, measure));
  const width = Math.max(0, ...lines.map((line) => line.width));
  let at = 0;

  for (const line of lines) {
    const slot = line.size * LINE_HEIGHT_RATIO;
    line.y = at + slot / 2;
    at += slot;
    if (line.rule) {
      line.width = width;
    }
  }

  const first = lines[0];
  const last = lines.at(-1);
  const leading = first ? (first.size * (LINE_HEIGHT_RATIO - 1)) / 2 : 0;
  const trailing = last ? (last.size * (LINE_HEIGHT_RATIO - 1)) / 2 : 0;

  for (const line of lines) {
    line.y -= leading;
  }

  return { lines, width, height: at - leading - trailing };
}

function labelLine(parsed: ParsedLine, size: number, measure: LabelMeasure): LabelLine {
  const lineSize = parsed.level ? size * HEADING_RATIOS[parsed.level] : size;
  const base = { text: parsed.text, x: 0, y: 0, size: lineSize };

  if (parsed.rule) {
    return { ...base, width: 0, rule: true };
  }

  const heading = parsed.level !== 0;
  const runs = labelRuns(parsed, heading, lineSize, measure);
  const width = runs.reduce((sum, run) => sum + run.width, 0);
  const bold = heading && parsed.text ? [[0, parsed.text.length] as BoldRange] : boldRanges(parsed.bold);
  const markup = {
    ...(parsed.level ? { heading: true as const, level: parsed.level } : {}),
    ...(bold.length ? { bold } : {}),
  };

  if (runs.length <= 1) {
    return { ...base, ...markup, width };
  }

  return { ...base, ...markup, width, runs: runs.map(({ text, x, bold: isBold }) => ({ text, x, bold: isBold })) };
}

function labelRuns(parsed: ParsedLine, heading: boolean, size: number, measure: LabelMeasure): (LabelRun & { width: number })[] {
  if (parsed.text === "") {
    return [];
  }

  const spans: [number, number, boolean][] = [];
  let at = 0;
  for (const [from, to] of heading ? [] : boldRanges(parsed.bold)) {
    if (from > at) {
      spans.push([at, from, false]);
    }
    spans.push([from, to, true]);
    at = to;
  }
  if (at < parsed.text.length) {
    spans.push([at, parsed.text.length, heading]);
  }

  let x = 0;
  return spans.map(([from, to, bold]) => {
    const text = parsed.text.slice(from, to);
    const width = measure(text, size, bold);
    const run = { text, x, bold, width };
    x += width;
    return run;
  });
}
