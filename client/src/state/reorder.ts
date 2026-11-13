import { byZThenId } from "../domain/order";

interface Stacked {
  id: string;
  z: number;
}

// The `z` each chosen object takes to bring the selection above everything else, or below it, keeping their order
// among themselves ([OBJ-4d]). None when the selection is already clear of the rest.
export function reorderedZ(chosen: readonly Stacked[], everything: readonly Stacked[], toFront: boolean): { id: string; z: number }[] {
  const ordered = [...chosen].sort(byZThenId);
  const chosenIds = new Set(ordered.map((object) => object.id));
  const others = everything.filter((object) => !chosenIds.has(object.id));
  const first = ordered[0];
  const last = ordered[ordered.length - 1];

  if (!first || !last) {
    return [];
  }

  const settled = toFront ? others.every((object) => object.z < first.z) : others.every((object) => object.z > last.z);
  if (settled) {
    return [];
  }

  const zs = everything.map((object) => object.z);
  const edge = toFront ? Math.max(...zs) + 1 : Math.min(...zs) - 1;

  return ordered.map((object) => ({ id: object.id, z: toFront ? edge + (object.z - first.z) : edge - (last.z - object.z) }));
}
