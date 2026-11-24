import { describe, expect, it } from "vitest";

import { appliedOps } from "../src/domain/batch";
import type { OpEvent } from "../src/domain/wire";
import { Selection } from "../src/state/selection.svelte";
import { objectsOf, opEvent, room } from "./domain-fixtures";

function watched(): { selection: Selection; changes: (readonly string[])[] } {
  const selection = new Selection();
  const changes: (readonly string[])[] = [];

  selection.changed.on(({ ids }) => changes.push(ids));

  return { selection, changes };
}

function added(...ids: string[]): OpEvent {
  const adds = ids.map((id) => ({ type: "add" as const, object: room(id, 0, 0, 10, 10) }));

  return opEvent(2, adds.length === 1 ? { op_id: "o", ...adds[0]! } : { op_id: "o", type: "batch", ops: adds }, [], "me");
}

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

  it("selects an expected add once it is echoed", () => {
    const { selection } = watched();
    selection.select(["old"]);
    selection.expectOnEcho(selection.beginAdding(), ["a"]);

    selection.selectEchoed(appliedOps(added("a")));

    expect(selection.ids).toEqual(["a"]);
  });

  it("selects only the expected adds of an echoed batch, in their order", () => {
    const { selection } = watched();
    selection.expectOnEcho(selection.beginAdding(), ["c", "a"]);

    selection.selectEchoed(appliedOps(added("a", "b", "c")));

    expect(selection.ids).toEqual(["a", "c"]);
  });

  it("announces an echoed add that is already selected", () => {
    const { selection, changes } = watched();
    selection.select(["a"]);
    selection.expectOnEcho(selection.beginAdding(), ["a"]);

    selection.selectEchoed(appliedOps(added("a")));

    expect(changes).toEqual([["a"], ["a"]]);
  });

  it("leaves the selection alone for an echo it expected nothing from", () => {
    const { selection, changes } = watched();
    selection.select(["old"]);

    selection.selectEchoed(appliedOps(added("a")));

    expect(selection.ids).toEqual(["old"]);
    expect(changes).toHaveLength(1);
  });

  it("selects an add once only", () => {
    const { selection } = watched();
    selection.expectOnEcho(selection.beginAdding(), ["a"]);
    selection.selectEchoed(appliedOps(added("a")));
    selection.select(["old"]);

    selection.selectEchoed(appliedOps(added("a")));

    expect(selection.ids).toEqual(["old"]);
  });

  it("forgets the adds of an op that settled without an echo", () => {
    const { selection } = watched();
    selection.expectOnEcho(selection.beginAdding(), ["a", "b"]);

    selection.forget({ op_id: "o", type: "batch", ops: [{ type: "add", object: room("a", 0, 0, 10, 10) }] });
    selection.selectEchoed(appliedOps(added("a", "b")));

    expect(selection.ids).toEqual(["b"]);
  });

  it("selects no echoed add once the member selected after the action", () => {
    const { selection } = watched();
    selection.expectOnEcho(selection.beginAdding(), ["a"]);
    selection.select(["old"]);

    selection.selectEchoed(appliedOps(added("a")));

    expect(selection.ids).toEqual(["old"]);
  });

  it("selects no echoed add once the member toggled an object after the action", () => {
    const { selection } = watched();
    selection.expectOnEcho(selection.beginAdding(), ["a"]);
    selection.toggle("old");

    selection.selectEchoed(appliedOps(added("a")));

    expect(selection.ids).toEqual(["old"]);
  });

  it("selects no echoed add of an older action once a newer one was sent", () => {
    const { selection } = watched();
    selection.expectOnEcho(selection.beginAdding(), ["a"]);
    selection.expectOnEcho(selection.beginAdding(), ["b"]);

    selection.selectEchoed(appliedOps(added("a")));
    expect(selection.ids).toEqual([]);

    selection.selectEchoed(appliedOps(added("b")));
    expect(selection.ids).toEqual(["b"]);
  });

  it("counts no dropped object as the member changing the selection", () => {
    const { selection } = watched();
    selection.select(["r"]);
    selection.expectOnEcho(selection.beginAdding(), ["a"]);
    selection.prune(objectsOf());

    selection.selectEchoed(appliedOps(added("a")));

    expect(selection.ids).toEqual(["a"]);
  });

  it("counts no echoed selection as the member changing the selection", () => {
    const { selection } = watched();
    selection.expectOnEcho(selection.beginAdding(), ["a"]);
    const uploading = selection.beginAdding();
    selection.selectEchoed(appliedOps(added("a")));
    selection.expectOnEcho(uploading, ["b"]);

    selection.selectEchoed(appliedOps(added("b")));

    expect(selection.ids).toEqual(["b"]);
  });
});
