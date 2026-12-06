// Member text without the characters the server refuses ([OPS-18], [CHAM-1k], [CHAM-4p]): a line-ending character
// becomes a line break in a note's text or a label, and a space in a name; any other refused character is removed
// ([UI-95], [UI-95b]).

import type { ObjectOpDraft, ObjectPatch, OpDraft, Props } from "./wire";

const CRLF = "\r\n";
const LINE_ENDINGS = /[\r\u000B\u000C\u0085\u2028\u2029]/g;
const NAME_LINE_ENDINGS = /[\t\n\r\u000B\u000C\u0085\u2028\u2029]/g;
const REFUSED_BEYOND_TEXT = /[\u0000-\u0008\u000E-\u001F\u007F-\u009F]/g;
const REFUSED = /[\u0000-\u001F\u007F-\u009F]/g;

// A note's text or a label: line endings become `\n`, tab and `\n` stay.
export function cleanText(text: string): string {
  return text.replaceAll(CRLF, "\n").replace(LINE_ENDINGS, "\n").replace(REFUSED_BEYOND_TEXT, "");
}

// A chamber name or a display name, one line: line endings and tabs become one space each, and a CRLF just one.
export function cleanName(name: string): string {
  return name.replaceAll(CRLF, " ").replace(NAME_LINE_ENDINGS, " ").replace(REFUSED, "");
}

// Where `offset` in `text` lands once `clean` has been applied to the whole of it.
export function cleanedOffset(text: string, offset: number, clean: (text: string) => string): number {
  return clean(text.slice(0, offset)).length;
}

function cleanedProps(props: Props): Props {
  const cleaned: Record<string, unknown> = { ...props };

  for (const key of ["text", "label"]) {
    const value = cleaned[key];
    if (typeof value === "string") {
      cleaned[key] = cleanText(value);
    }
  }

  return cleaned as unknown as Props;
}

function cleanedPatch(patch: ObjectPatch): ObjectPatch {
  return patch.props === undefined ? patch : { ...patch, props: cleanedProps(patch.props) };
}

function cleanedObjectOp(op: ObjectOpDraft): ObjectOpDraft {
  switch (op.type) {
    case "add":
      return { ...op, object: { ...op.object, props: cleanedProps(op.object.props) } as typeof op.object };
    case "update":
      return { ...op, patch: cleanedPatch(op.patch) };
    case "delete":
      return op;
  }
}

// An op as the seat sends it: its note text and labels cleaned as text, a chamber name as a name; a revert, which
// holds none, is left alone ([UI-95c]).
export function cleanedOp(op: OpDraft): OpDraft {
  switch (op.type) {
    case "add":
    case "update":
    case "delete":
      return cleanedObjectOp(op);
    case "batch":
      return { ...op, ops: op.ops.map(cleanedObjectOp) };
    case "meta":
      return typeof op.patch.name === "string" ? { ...op, patch: { ...op.patch, name: cleanName(op.patch.name) } } : op;
    case "revert":
      return op;
  }
}
