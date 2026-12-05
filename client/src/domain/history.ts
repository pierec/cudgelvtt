// This seat's undo history ([UNDO-1]): a step for each applied op of this seat's user actions, undone and redone by
// asking the server to revert an op ([UNDO-4]).
//
// A step names the seq of the op that last applied it and the objects that op changed. Undo sends a `revert` of that
// seq; once the revert applies, the step lands in the redo list under the revert's own seq, which redo reverts in turn.
// The history holds no copy of any object: the server puts back what the op changed, and judges whether it still can
// ([UNDO-14], [UNDO-18]). A revert that does not apply discards its step, and its refusal leaves the notice
// ([UNDO-11]).

import { appliedOps, sentOps } from "./batch";
import type { AppliedOp } from "./batch";
import type { OpDraft, OpEvent, RevertOpDraft, SubmittedOp } from "./wire";

export const HISTORY_LIMIT = 100;

// How a step's op changed an object. Its revert does the reverse: it removes an object the op added, adds back one the
// op deleted, and puts back one the op changed ([OPS-16], [UI-71h]).
export type ObjectChange = "added" | "changed" | "deleted";

export interface StepObject {
  id: string;
  change: ObjectChange;
}

interface Step {
  seq: number;
  objects: StepObject[];
}

export interface HistoryOptions {
  send: (op: RevertOpDraft) => string;
  limit?: number;
}

export interface History {
  action(opId: string): void;
  applied(event: OpEvent): void;
  settled(op: SubmittedOp, seq: number | null): void;
  undo(): void;
  redo(): void;
  reverting(opId: string): readonly StepObject[];
  undoDepth(): number;
  redoDepth(): number;
}

// An op this seat sent whose event the history awaits: a user action's, which lands in the undo list, or the revert an
// undo or redo sent, with the step it reverts.
interface Awaited {
  into: Step[];
  reverts?: Step;
}

// `send(op)` submits a revert and returns its op id.
export function createHistory({ send, limit = HISTORY_LIMIT }: HistoryOptions): History {
  const undoList: Step[] = [];
  const redoList: Step[] = [];
  const awaited = new Map<string, Awaited>();

  // The op of a user action, a step once it applies ([UNDO-2], [UNDO-3]).
  function action(opId: string): void {
    awaited.set(opId, { into: undoList });
  }

  // Told of every op event: an op this seat awaits lands as a step under the event's seq.
  function applied(event: OpEvent): void {
    const sent = taken(event.op.op_id);
    if (sent) {
      land(sent, event.seq, stepObjects(event));
    }
  }

  // Told once per op this seat sent, when it stops pending, with the seq it applied as, if any. One a resync snapshot
  // settled as applied before its event arrived lands all the same, with what it was sent to change, or the reverse
  // of the step it reverted ([UNDO-2], [UNDO-20]). One that did not apply leaves no step ([UNDO-16]), and the step its
  // revert took is discarded ([UNDO-11]).
  function settled(op: SubmittedOp, seq: number | null): void {
    const sent = taken(op.op_id);
    if (sent && seq !== null) {
      land(sent, seq, sent.reverts ? reversed(sent.reverts.objects) : sentObjects(op));
    }
  }

  function taken(opId: string): Awaited | undefined {
    const sent = awaited.get(opId);
    awaited.delete(opId);

    return sent;
  }

  // A user action's step empties the redo list ([UNDO-8b]). Each list keeps its latest steps ([UNDO-9]).
  function land(sent: Awaited, seq: number, objects: StepObject[]): void {
    if (!sent.reverts) {
      redoList.length = 0;
    }

    sent.into.push({ seq, objects });
    if (sent.into.length > limit) {
      sent.into.splice(0, sent.into.length - limit);
    }
  }

  function undo(): void {
    replay(undoList, redoList);
  }

  function redo(): void {
    replay(redoList, undoList);
  }

  // Reverts the op that last applied the latest step of `from`; the step lands in `into` once the revert applies
  // ([UNDO-4], [UNDO-8]).
  function replay(from: Step[], into: Step[]): void {
    const step = from.pop();
    if (step) {
      awaited.set(send({ type: "revert", seq: step.seq }), { into, reverts: step });
    }
  }

  // The objects of the step that the revert `opId` reverts; none for any other op.
  function reverting(opId: string): readonly StepObject[] {
    return awaited.get(opId)?.reverts?.objects ?? [];
  }

  return {
    action,
    applied,
    settled,
    undo,
    redo,
    reverting,
    undoDepth: () => undoList.length,
    redoDepth: () => redoList.length,
  };
}

// Told of each object an op meets, in order: whether it existed before and whether it exists after.
type Meet = (id: string, existed: boolean, exists: boolean) => void;

// The objects an op event changed: each op's target, each of its effects' and each delete's deleted children, every op
// of a batch or a revert counted ([UNDO-14]).
export function stepObjects(event: OpEvent): StepObject[] {
  return met((meet) => {
    for (const { op, effects, deleted = [] } of appliedOps(event)) {
      meetOp(op, meet);

      for (const effect of effects) {
        meet(effect.id, true, true);
      }

      for (const id of deleted) {
        meet(id, true, false);
      }
    }
  });
}

// The objects an op was sent to change, for one whose event never arrived: its targets, without the effects and
// deleted children only its event names.
export function sentObjects(op: OpDraft): StepObject[] {
  return met((meet) => {
    for (const sent of sentOps(op)) {
      meetOp(sent, meet);
    }
  });
}

// The objects of a revert's step, from the step it reverted: the revert did the reverse of that step's op.
export function reversed(objects: readonly StepObject[]): StepObject[] {
  const reverse: Record<ObjectChange, ObjectChange> = { added: "deleted", changed: "changed", deleted: "added" };

  return objects.map(({ id, change }) => ({ id, change: reverse[change] }));
}

function meetOp(op: AppliedOp | OpDraft, meet: Meet): void {
  if (op.type === "add") {
    meet(op.object.id, false, true);
  } else if (op.type === "update") {
    meet(op.id, true, true);
  } else if (op.type === "delete") {
    meet(op.id, true, false);
  }
}

// Each object met, once, with how the ops changed it from before the first that met it to after the last.
function met(visit: (meet: Meet) => void): StepObject[] {
  const seen = new Map<string, { existed: boolean; exists: boolean }>();

  visit((id, existed, exists) => {
    const known = seen.get(id);
    if (known) {
      known.exists = exists;
    } else {
      seen.set(id, { existed, exists });
    }
  });

  return [...seen].map(([id, { existed, exists }]) => ({ id, change: existed === exists ? "changed" : exists ? "added" : "deleted" }));
}
