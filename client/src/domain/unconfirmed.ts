// Which objects the board marks for work the server has not confirmed ([UI-71] to [UI-73]): an object an unconfirmed
// op or held note text adds or changes is marked changed, and one an unconfirmed op deletes, with the children of a
// deleted room, is marked deleting. An unconfirmed revert marks the objects of the step it reverts in the same way, as
// deleting those it removes, which the step's op added ([UI-71h]).

import { sentOps } from "./batch";
import type { Objects } from "./geometry";
import type { StepObject } from "./history";
import type { Preview } from "./model";
import { isFilledContainer } from "./wire";
import type { BoardObject, SubmittedOp } from "./wire";

export interface UnconfirmedMarks {
  changed: ReadonlySet<string>;
  deleting: ReadonlySet<string>;
}

export const NO_MARKS: UnconfirmedMarks = { changed: new Set(), deleting: new Set() };

export interface UnconfirmedWork {
  // The objects as the board shows them; only those are marked.
  objects: Objects;
  // The previews the board shows, each with the ops it awaits.
  previews: readonly Preview[];
  // The ops this seat issued that are unconfirmed.
  unconfirmed: readonly SubmittedOp[];
  // The notes whose text is held while edits are paused ([SYNC-15f]).
  held: Iterable<string>;
  // The image adds still unconfirmed from their drop or keypress ([UI-70c], [UI-71f]).
  imageAdds?: Iterable<string>;
  // The objects of the step a revert this seat sent reverts, by the revert's op id.
  reverting?: (opId: string) => readonly StepObject[];
}

export function unconfirmedMarks({ objects, previews, unconfirmed, held, imageAdds = [], reverting = () => [] }: UnconfirmedWork): UnconfirmedMarks {
  const opIds = new Set(unconfirmed.map((op) => op.op_id));
  const changed = new Set<string>([...held, ...imageAdds]);
  const deleted = new Set<string>();

  for (const preview of previews) {
    if ([...preview.awaiting].some((opId) => opIds.has(opId))) {
      for (const id of [...preview.adds.keys(), ...preview.patches.keys()]) {
        changed.add(id);
      }
    }
  }

  for (const { id, change } of unconfirmed.flatMap((op) => (op.type === "revert" ? reverting(op.op_id) : []))) {
    (change === "added" ? deleted : changed).add(id);
  }

  for (const sent of unconfirmed.flatMap(sentOps)) {
    if (sent.type === "add") {
      changed.add(sent.object.id);
    } else if (sent.type === "update") {
      changed.add(sent.id);
    } else if (sent.type === "delete") {
      deleted.add(sent.id);
    }
  }

  const goesWithParent = (object: BoardObject): boolean => deleted.has(object.parent) && isFilledContainer(objects.get(object.parent)?.kind);
  const deleting = new Set([...objects.values()].filter((object) => deleted.has(object.id) || goesWithParent(object)).map((object) => object.id));
  const marked = [...changed].filter((id) => objects.has(id) && !deleting.has(id));

  if (marked.length === 0 && deleting.size === 0) {
    return NO_MARKS;
  }

  return { changed: new Set(marked), deleting };
}
