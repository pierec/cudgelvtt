// The ops of one action sent as one `batch` ([SYNC-12], [OPS-12]), and an op event taken apart into the ops it applied.

import type { BatchedOp, Effect, MetaOpDraft, ObjectOpDraft, Op, OpDraft, RevertOpDraft } from "./wire";

// An op as applied on its own, outside any batch. A revert stands for the effects it applies after its ops, and changes
// no object itself.
export type AppliedOp = BatchedOp | MetaOpDraft | RevertOpDraft;

export interface Applied {
  op: AppliedOp;
  effects: Effect[];
  deleted?: string[];
}

// The op that sends `ops`: nothing for none, the op itself for one, and one batch of them all, in order, for several.
export function batched(ops: readonly ObjectOpDraft[]): OpDraft | null {
  if (ops.length <= 1) {
    return ops[0] ?? null;
  }

  return { type: "batch", ops: [...ops] };
}

// The ids a delete removed, on a batch's delete itself or at the top of a plain delete's event ([ROOM-6d]).
function deletedOf(deleted: readonly string[] | undefined): Partial<Pick<Applied, "deleted">> {
  return deleted?.length ? { deleted: [...deleted] } as const : {};
}

// One op of a batch or a revert, a delete with the effects it carries ([SYNC-11b]).
function appliedOf(inner: BatchedOp): Applied {
  return {
    op: inner,
    effects: inner.type === "delete" ? [...(inner.effects ?? [])] : [],
    ...deletedOf(inner.type === "delete" ? inner.deleted : undefined),
  };
}

// The ops an op event applied, in the order they applied, each with its own effects: a batch's ops, a revert's ops
// followed by the revert with the event's effects ([SYNC-3c]), or the op alone with the event's.
export function appliedOps(event: { op: Op; effects?: readonly Effect[]; deleted?: readonly string[] }): Applied[] {
  const { op } = event;

  if (op.type === "batch") {
    return op.ops.map(appliedOf);
  }

  if (op.type === "revert") {
    return [...op.ops.map(appliedOf), { op: { type: "revert", seq: op.seq }, effects: [...(event.effects ?? [])] }];
  }

  return [{ op, effects: [...(event.effects ?? [])], ...deletedOf(op.type === "delete" ? event.deleted : undefined) }];
}

// The ops an op sends: a batch's, or the op alone.
export function sentOps(op: OpDraft): OpDraft[] {
  return op.type === "batch" ? op.ops : [op];
}
