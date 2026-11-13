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

// Every object in draw order: roots by [byZThenId], each followed by its children in the same order.
export function drawOrder<T extends BoardObject | NewObject>(objects: ReadonlyMap<string, T>): T[] {
  const all = [...objects.values()];
  const roots = all.filter((object) => !objects.has(object.parent)).sort(byZThenId);
  const ordered: T[] = [];

  for (const root of roots) {
    ordered.push(root, ...all.filter((object) => object.parent === root.id).sort(byZThenId));
  }

  return ordered;
}
