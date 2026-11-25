import { describe, expect, it } from "vitest";

import { createPreview } from "../src/domain/model";
import { unconfirmedMarks } from "../src/domain/unconfirmed";
import type { SubmittedOp } from "../src/domain/wire";
import { line, note, objectsOf, room } from "./domain-fixtures";

const objects = objectsOf(room("hall", 0, 0, 100, 100), note("child", 10, 10, { parent: "hall" }), note("a", 200, 0), note("b", 300, 0), line("rope", 0, 0, [{ object: "hall" }, { object: "a" }]));

const marksOf = (unconfirmed: SubmittedOp[], previews = [createPreview()], held: string[] = [], imageAdds: string[] = []) => {
  const marks = unconfirmedMarks({ objects, previews, unconfirmed, held, imageAdds });

  return { changed: [...marks.changed].sort(), deleting: [...marks.deleting].sort() };
};

describe("unconfirmed marks", () => {
  it("marks nothing while no op is unconfirmed and no note text is held", () => {
    const preview = createPreview();
    preview.patches.set("a", { x: 5 });
    preview.awaiting.add("op1");

    expect(marksOf([], [preview])).toEqual({ changed: [], deleting: [] });
  });

  it("marks what a preview adds or patches for an unconfirmed op, and nothing for an op confirmed in time", () => {
    const late = createPreview();
    late.adds.set("a", note("a", 200, 0));
    late.awaiting.add("op1");
    const quick = createPreview();
    quick.patches.set("b", { x: 5 });
    quick.awaiting.add("op2");

    expect(marksOf([{ op_id: "op1", type: "add", object: note("a", 200, 0) }], [late, quick])).toEqual({ changed: ["a"], deleting: [] });
  });

  it("marks each object a batch updates without a preview, as an undo does", () => {
    const batch: SubmittedOp = { op_id: "op1", type: "batch", ops: [{ type: "update", id: "a", kind: "note", patch: { x: 1 } }, { type: "update", id: "b", kind: "note", patch: { x: 2 } }] };

    expect(marksOf([batch])).toEqual({ changed: ["a", "b"], deleting: [] });
  });

  it("marks a deleted room and its children as deleting, but not a line whose end the delete frees", () => {
    expect(marksOf([{ op_id: "op1", type: "delete", id: "hall" }])).toEqual({ changed: [], deleting: ["child", "hall"] });
  });

  it("marks an object both changed and deleted as deleting", () => {
    const update: SubmittedOp = { op_id: "op1", type: "update", id: "a", kind: "note", patch: { x: 1 } };

    expect(marksOf([update, { op_id: "op2", type: "delete", id: "a" }])).toEqual({ changed: [], deleting: ["a"] });
  });

  it("marks a note whose text is held as changed", () => {
    expect(marksOf([], undefined, ["a"])).toEqual({ changed: ["a"], deleting: [] });
  });

  it("marks a pending image add once even when its op also marks it", () => {
    expect(marksOf([{ op_id: "op1", type: "add", object: note("a", 200, 0) }], undefined, [], ["a", "a"])).toEqual({ changed: ["a"], deleting: [] });
  });

  it("marks only objects the board shows, and nothing for a meta op", () => {
    expect(marksOf([{ op_id: "op1", type: "meta", patch: { name: "Crypt" } }, { op_id: "op2", type: "add", object: note("gone", 0, 0) }])).toEqual({ changed: [], deleting: [] });
  });
});
