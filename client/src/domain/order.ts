import type { BoardObject, NewObject } from "./wire";

interface Ordered {
  id: string;
  z?: number;
}

// Draw order among siblings: ascending `z`, equal `z` by ascending `id` ([OBJ-4c]); the greater is on top.
export function byZThenId(a: Ordered, b: Ordered): number {
  if (a.z !== b.z) {
    return Number(a.z) - Number(b.z);
  }

  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// Every object in draw order: rooms first, then non-rooms, each group by [byZThenId] ([ROOM-8], [ROOM-8b]).
export function drawOrder<T extends BoardObject | NewObject>(objects: ReadonlyMap<string, T>): T[] {
  const all = [...objects.values()];

  return all
    .filter((object) => object.kind === "room")
    .sort(byZThenId)
    .concat(all.filter((object) => object.kind !== "room").sort(byZThenId));
}
