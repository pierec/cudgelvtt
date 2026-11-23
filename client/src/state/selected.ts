// The selected objects the board shows, in the order they were selected.

import type { Objects } from "../domain/geometry";
import type { BoardObject } from "../domain/wire";

export function selectedObjects(shown: Objects, ids: readonly string[]): BoardObject[] {
  return ids.map((id) => shown.get(id)).filter((object): object is BoardObject => object !== undefined);
}
