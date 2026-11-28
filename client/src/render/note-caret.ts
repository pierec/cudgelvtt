// Where a click on a drawn note falls in its source text.

import { objectCenter } from "../domain/geometry";
import type { Objects } from "../domain/geometry";
import type { NoteObject, Point } from "../domain/wire";
import { noteLineAdvance } from "./layout";
import type { NoteItem } from "./layout";
import { headingSize, noteCaretOffset } from "./note-text";
import type { NoteTextLayout } from "./note-text";
import { NOTE_PADDING } from "./style";

export function noteCaretAt(item: NoteItem, object: NoteObject, objects: Objects, at: Point): number {
  const center = objectCenter(object, objects);
  const radians = (item.rot * Math.PI) / 180;
  const dx = at.x - center.x;
  const dy = at.y - center.y;
  const localX = dx * Math.cos(radians) + dy * Math.sin(radians);
  const localY = -dx * Math.sin(radians) + dy * Math.cos(radians);
  const textX = localX + object.w / 2 - NOTE_PADDING;
  let textY = localY + object.h / 2 - NOTE_PADDING;

  let line = 0;
  for (const drawn of item.lines) {
    if (textY < drawn.height) {
      break;
    }

    textY -= drawn.height;
    line += 1;
  }

  line = Math.min(line, Math.max(0, item.lines.length - 1));
  const drawn = item.lines[line];
  const advance = drawn ? noteLineAdvance(item, drawn) : item.advance;
  const column = Math.max(0, Math.min(Math.floor((textX - (drawn?.offset ?? 0)) / advance + 0.5), drawn?.text.length ?? 0));
  const options: NoteTextLayout = {
    size: item.size,
    wrap: object.props?.wrap !== false,
    textWidth: item.textWidth,
    advance: (size: number): number => {
      if (size === headingSize(item.size, 1)) {
        return item.headingAdvance[1];
      }

      return size === headingSize(item.size, 2) ? item.headingAdvance[2] : (item.advance * size) / item.size;
    },
  };

  return noteCaretOffset(String(object.props?.text ?? ""), options, { line, column });
}
