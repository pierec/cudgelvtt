import { describe, expect, it } from "vitest";

import type { SubmittedOp } from "../src/domain/wire";
import { Selection } from "../src/state/selection.svelte";
import { objectsOf, room } from "./domain-fixtures";

function watched(): { selection: Selection; changes: (readonly string[])[] } {
  const selection = new Selection();
  const changes: (readonly string[])[] = [];

  selection.changed.on(({ ids }) => changes.push(ids));

  return { selection, changes };
}

function adding(...ids: string[]): SubmittedOp {
  const ops = ids.map((id) => ({ type: "add" as const, object: room(id, 0, 0, 10, 10) }));

  return { op_id: "o", ...(ops.length === 1 ? ops[0]! : { type: "batch", ops }) } as SubmittedOp;
}

const APPLIED = { refusal: null, unsent: false, ignored: false, seq: 2 };
const REFUSED = { refusal: "object_quota_exceeded", unsent: false, ignored: false, seq: null };

describe("the selection", () => {
  it("selects the ids given", () => {
    const { selection, changes } = watched();

    selection.select(["a", "b"]);

    expect(selection.ids).toEqual(["a", "b"]);
    expect(changes).toEqual([["a", "b"]]);
  });

  it("announces the same ids selected again", () => {
    const { selection, changes } = watched();
    selection.select(["a", "b"]);

    selection.select(["a", "b"]);

    expect(changes).toEqual([["a", "b"], ["a", "b"]]);
  });

  it("toggles an object in and out of the selection", () => {
    const { selection, changes } = watched();
    selection.select(["a"]);

    selection.toggle("b");
    expect(selection.ids).toEqual(["a", "b"]);

    selection.toggle("a");
    expect(selection.ids).toEqual(["b"]);
    expect(changes).toEqual([["a"], ["a", "b"], ["b"]]);
  });

  it("clears the selection, announcing it even when nothing was selected", () => {
    const { selection, changes } = watched();

    selection.clear();
    selection.select(["a"]);
    selection.clear();

    expect(selection.ids).toEqual([]);
    expect(changes).toEqual([[], ["a"], []]);
  });

  it("keeps only the ids that are shown", () => {
    const { selection, changes } = watched();
    selection.select(["a", "b", "c"]);

    selection.prune(objectsOf(room("a", 0, 0, 10, 10), room("c", 0, 0, 10, 10)));

    expect(selection.ids).toEqual(["a", "c"]);
    expect(changes).toEqual([["a", "b", "c"], ["a", "c"]]);
  });

  it("announces nothing when everything selected is shown", () => {
    const { selection, changes } = watched();
    selection.select(["a"]);

    selection.prune(objectsOf(room("a", 0, 0, 10, 10)));

    expect(changes).toHaveLength(1);
  });

  it("takes the adds of a placing action as the only selection", () => {
    const { selection, changes } = watched();
    selection.select(["r"]);

    selection.placed(["a", "b"]);

    expect(selection.ids).toEqual(["a", "b"]);
    expect(changes).toEqual([["r"], ["a", "b"]]);
  });

  it("keeps the placed selection when its op is echoed", () => {
    const { selection } = watched();
    selection.select(["r"]);
    selection.placed(["a"]);

    selection.settle(adding("a"), APPLIED);

    expect(selection.ids).toEqual(["a"]);
  });

  it("restores the replaced selection when the op is refused", () => {
    const { selection } = watched();
    selection.select(["r"]);
    selection.placed(["a"]);

    selection.settle(adding("a"), REFUSED);

    expect(selection.ids).toEqual(["r"]);
  });

  it("restores the replaced selection when the op was never sent or skipped", () => {
    const { selection } = watched();
    selection.select(["r"]);
    selection.placed(["a"]);

    selection.settle(adding("a"), { ...APPLIED, unsent: true, seq: null });
    expect(selection.ids).toEqual(["r"]);

    selection.placed(["b"]);
    selection.settle(adding("b"), { ...APPLIED, ignored: true, seq: null });
    expect(selection.ids).toEqual(["r"]);
  });

  it("restores nothing for an op with no adds this action selected", () => {
    const { selection } = watched();
    selection.select(["r"]);
    selection.placed(["a"]);

    selection.settle(adding("other"), REFUSED);

    expect(selection.ids).toEqual(["a"]);
  });

  it("restores the replaced selection after an echoed add goes away", () => {
    const { selection } = watched();
    selection.select(["r"]);
    selection.placed(["a"]);

    selection.settle(adding("a"), APPLIED);
    selection.prune(objectsOf(room("r", 0, 0, 10, 10)));

    expect(selection.ids).toEqual(["r"]);
  });

  it("restores the replaced selection when a selected add goes away", () => {
    const { selection } = watched();
    selection.select(["r"]);
    selection.placed(["a", "b"]);

    selection.prune(objectsOf(room("r", 0, 0, 10, 10)));

    expect(selection.ids).toEqual(["r"]);
  });

  it("restores only what the board still shows", () => {
    const { selection } = watched();
    selection.select(["r", "gone"]);
    selection.placed(["a"]);

    selection.prune(objectsOf(room("r", 0, 0, 10, 10)));

    expect(selection.ids).toEqual(["r"]);
  });

  it("restores an empty selection when nothing was selected before the action", () => {
    const { selection, changes } = watched();

    selection.placed(["a"]);
    selection.settle(adding("a"), REFUSED);

    expect(selection.ids).toEqual([]);
    expect(changes).toEqual([["a"], []]);
  });

  it("does not restore once the member selected again", () => {
    const { selection } = watched();
    selection.select(["r"]);
    selection.placed(["a"]);
    selection.select(["s"]);

    selection.settle(adding("a"), REFUSED);
    selection.prune(objectsOf(room("s", 0, 0, 10, 10), room("r", 0, 0, 10, 10)));

    expect(selection.ids).toEqual(["s"]);
  });

  it("does not restore an older action once a newer one placed", () => {
    const { selection } = watched();
    selection.select(["r"]);
    selection.placed(["a"]);
    selection.placed(["b"]);

    selection.settle(adding("a"), REFUSED);
    expect(selection.ids).toEqual(["b"]);

    selection.prune(objectsOf(room("r", 0, 0, 10, 10), room("a", 0, 0, 10, 10)));
    expect(selection.ids).toEqual(["a"]);
  });

  it("restores only once", () => {
    const { selection, changes } = watched();
    selection.select(["r"]);
    selection.placed(["a"]);

    selection.settle(adding("a"), REFUSED);
    selection.prune(objectsOf(room("r", 0, 0, 10, 10)));

    expect(selection.ids).toEqual(["r"]);
    expect(changes).toEqual([["r"], ["a"], ["r"]]);
  });
});

describe("a placing action whose objects show later", () => {
  it("takes the selection when they show, keeping what it replaced", () => {
    const { selection } = watched();
    selection.select(["r"]);
    const since = selection.placing();

    selection.placedLater(["i"], since);
    expect(selection.ids).toEqual(["i"]);

    selection.prune(objectsOf(room("r", 0, 0, 10, 10)));
    expect(selection.ids).toEqual(["r"]);
  });

  it("leaves the selection the member changed since it began", () => {
    const { selection } = watched();
    const since = selection.placing();
    selection.select(["r"]);

    selection.placedLater(["i"], since);

    expect(selection.ids).toEqual(["r"]);
  });

  it("counts a selection of the ids already selected as no change", () => {
    const { selection } = watched();
    selection.select(["r"]);
    const since = selection.placing();
    selection.select(["r"]);

    selection.placedLater(["i"], since);

    expect(selection.ids).toEqual(["i"]);
  });

  it("leaves the selection to a placing action begun since", () => {
    const { selection } = watched();
    const since = selection.placing();
    selection.placed(["a"]);

    selection.placedLater(["i"], since);

    expect(selection.ids).toEqual(["a"]);
  });

  it("leaves the selection to a later one whose objects show first", () => {
    const { selection } = watched();
    const earlier = selection.placing();
    const later = selection.placing();

    selection.placedLater(["b"], later);
    selection.placedLater(["a"], earlier);

    expect(selection.ids).toEqual(["b"]);
  });

  it("counts neither a restore nor a prune as the member's change", () => {
    const { selection } = watched();
    selection.select(["r", "gone"]);
    selection.placed(["a"]);
    const since = selection.placing();

    selection.settle(adding("a"), REFUSED);
    selection.prune(objectsOf(room("r", 0, 0, 10, 10)));
    expect(selection.ids).toEqual(["r"]);
    selection.placedLater(["i"], since);

    expect(selection.ids).toEqual(["i"]);
  });
});
