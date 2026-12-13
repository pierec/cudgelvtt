// A fake `Sync` for the board's and the edits' tests: a model the test sets, events the test emits, and every action
// sent recorded as one op and one undo step.

import { batched } from "../src/domain/batch";
import { applyOpEvent, createModel } from "../src/domain/model";
import type { BoardObject, ObjectOpDraft, OpEvent, SubmittedOp } from "../src/domain/wire";
import { createEmitter } from "../src/state/emitter";
import { EDITS_PAUSED } from "../src/state/sync.svelte";
import type { ObjectsReplaced, OpApplied, Settled, SnapshotApplied } from "../src/state/sync.svelte";

export interface SentAction {
  opId: string;
  ops: readonly ObjectOpDraft[];
  op: SubmittedOp;
}

export function fakeSync() {
  const model = createModel();
  const opApplied = createEmitter<OpApplied>();
  const snapshot = createEmitter<SnapshotApplied>();
  const replaced = createEmitter<ObjectsReplaced>();
  const settled = createEmitter<Settled>();
  const actions: SentAction[] = [];
  const refusals: string[] = [];

  return {
    // Edits are refused, as while the event stream is down.
    editsPaused: false,
    model,
    opApplied,
    snapshot,
    replaced,
    settled,
    actions,
    refusals,

    submitAction(ops: readonly ObjectOpDraft[]): string | null {
      const op = batched(ops);
      if (op === null) {
        return null;
      }

      if (this.editsPaused) {
        refusals.push(EDITS_PAUSED);
        return null;
      }

      const opId = `op-${actions.length + 1}`;
      const sent = { op_id: opId, ...op } as SubmittedOp;
      actions.push({ opId, ops: [...ops], op: sent });

      return opId;
    },

    refuse(code: string): void {
      refusals.push(code);
    },

    // The chamber becomes `objects`, as a snapshot leaves it.
    snapshotOf(...objects: BoardObject[]): void {
      const before = model.objects;
      model.objects = new Map(objects.map((object) => [object.id, object]));
      replaced.emit({ before, after: model.objects });
      snapshot.emit({ ownName: "Alda" });
    },

    apply(event: OpEvent, own = false): void {
      const before = new Map(model.objects);
      applyOpEvent(model, event);
      opApplied.emit({ event, before, after: model.objects, own, peers: [] });
    },

    // The action sent as `opId` was echoed, which can precede its POST answer.
    settle(opId: string): void {
      const action = actions.find((each) => each.opId === opId)!;
      settled.emit({ op: action.op, outcome: { refusal: null, unsent: false, ignored: false, seq: null } });
    },
  };
}

export type FakeSync = ReturnType<typeof fakeSync>;

// The model and the events of `sync` the image adds hear.
export function imageAddEvents({ model, settled, opApplied, replaced }: FakeSync) {
  return { model, settled, opApplied, replaced };
}
