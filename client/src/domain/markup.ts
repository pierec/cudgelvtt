// The light markup of note text ([OBJ-9f] to [OBJ-9j], [OBJ-9n], [OBJ-9o]), read one source line at a time, so a
// note and a label give the same text the same meaning.

export type BoldRange = [number, number];

export type HeadingLevel = 1 | 2;

// One source line with its markers removed: the drawn characters, their source positions, and which are bold.
export interface ParsedLine {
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

export function parseLine(source: string): ParsedLine {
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

// The drawn text of the first line that is not a rule, without its markers or outer spaces: what a label reads as in
// a sentence.
export function firstDrawnLine(text: string): string {
  for (const source of text.split("\n")) {
    const parsed = parseLine(source);
    const drawn = parsed.text.trim();

    if (!parsed.rule && drawn !== "") {
      return drawn;
    }
  }

  return "";
}

export function boldRanges(bold: readonly boolean[]): BoldRange[] {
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
