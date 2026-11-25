// This seat's undo history ([UNDO-1]): steps of applied ops, undone and redone by sending ordinary ops ([UNDO-4]).
//
// A step is the list of records of the ops one user action applied, in the order they applied, each op of a batch
// a record of its own ([UNDO-3]). A record holds the op as applied and the objects it changed as they were just
// before, which is what its inverse is built from. Undoing a step sends the inverses of its records in reverse order
// as one op, a batch when there are several ([SYNC-12], [UNDO-15]); the ops of that undo are recorded as they apply,
// and their records form the step that redo sends the inverses of in turn, so redo restores the original order
// ([UNDO-3b]).
//
// Undo never overwrites another member's edit ([UNDO-14]): a step is superseded once an op from anywhere but this seat
// changes an object the step changed, and a superseded step is discarded unsent. So an inverse can restore what was
// there before without looking at the board: nobody has changed it since.

import { appliedOps, batched } from "./batch";
import type { AppliedOp } from "./batch";
import type { Objects } from "./geometry";
import { applyToObjects } from "./model";
import type { BoardObject, Effect, ObjectOpDraft, ObjectPatch, Op, OpDraft, OpEvent } from "./wire";
import { updateOf } from "./wire";

export const HISTORY_LIMIT = 100;

export interface RecordedEffect extends Effect {
  before: BoardObject | null;
}

// An applied op and what it changed, as it was just before. A delete's `deletedBefore` holds the children the
// server removed with its target, in the order their ids arrived ([UNDO-7d]).
export interface OpRecord {
  op: AppliedOp;
  before: BoardObject | null;
  effects: RecordedEffect[];
  deleted?: string[];
  deletedBefore?: BoardObject[];
}

// How an op this seat sent stopped pending; see `createOutbox`.
export interface Outcome {
  refusal: string | null;
  unsent: boolean;
  ignored?: boolean;
}

export interface HistoryOptions {
  send: (op: OpDraft) => string;
  onChange?: () => void;
  onDiscarded?: () => void;
  limit?: number;
}

export interface History {
  action(opId: string): void;
  observe(event: OpEvent, objects: Objects): void;
  settled(op: { op_id: string }, outcome: Outcome, discarded?: boolean): void;
  undo(): void;
  redo(): void;
  clear(): void;
  supersedeAll(): void;
  undoDepth(): number;
  redoDepth(): number;
}

interface LandedStep {
  serial: number;
  records: OpRecord[];
  superseded: boolean;
}

interface StepList {
  steps: LandedStep[];
  floor: number;
}

interface Step {
  serial: number;
  into: StepList;
  records: OpRecord[];
  awaiting: Set<string>;
  discarded: boolean;
  superseded: boolean;
  open: boolean;
  byAction: boolean;
  // The landed step an undo or replay took this op from, to give back if the op never applies ([SYNC-16h]).
  source?: { list: StepList; landed: LandedStep };
}

// `send(op)` submits an op and returns its op id; `onChange()` is told whenever either list changes length, and
// `onDiscarded()` when a superseded step is dropped ([UNDO-14]); a refused op leaves the refusal's notice instead.
//
// Each step is numbered when it starts, and lands in its list in that order, so a step that finishes late still sits
// where it began. Each list also has a floor: a step that started below it lands nowhere, which is how a user action
// empties the redo list ([UNDO-8b]) and a clear empties both ([UNDO-12b]) even of steps still in flight.
export function createHistory({ send, onChange = () => {}, onDiscarded = () => {}, limit = HISTORY_LIMIT }: HistoryOptions): History {
  const undoList: StepList = { steps: [], floor: 0 };
  const redoList: StepList = { steps: [], floor: 0 };
  const steps = new Map<string, Step>();
  const inFlight = new Set<Step>();
  let started = 0;
  let collecting: Step | null = null;

  function newStep(into: StepList, { open = false, byAction = false } = {}): Step {
    const step: Step = { serial: started++, into, records: [], awaiting: new Set(), discarded: false, superseded: false, open, byAction };
    inFlight.add(step);

    return step;
  }

  // An op sent for a user action; every op sent within the same task belongs to the same action.
  function action(opId: string): void {
    if (!collecting) {
      collecting = newStep(undoList, { open: true, byAction: true });
      const step = collecting;

      queueMicrotask(() => {
        step.open = false;
        collecting = null;
        finish(step);
      });
    }

    collecting.awaiting.add(opId);
    steps.set(opId, collecting);
  }

  // Told of every op event before the model applies it, with the model's objects as they still are. An op this seat
  // sent is recorded in its step; any other supersedes every step that changed one of the same objects.
  function observe(event: OpEvent, objects: Objects): void {
    const step = steps.get(event.op.op_id);
    if (step) {
      step.records.push(...recordsOf(event, objects));
      return;
    }

    const touched = new Set(changedIds([event]));

    for (const candidate of [...inFlight, ...undoList.steps, ...redoList.steps]) {
      if (changedIds(candidate.records).some((id) => touched.has(id))) {
        candidate.superseded = true;
      }
    }
  }

  // Told when this seat may have missed op events, as on a resync: no step can be trusted not to be touched.
  function supersedeAll(): void {
    for (const candidate of [...inFlight, ...undoList.steps, ...redoList.steps]) {
      candidate.superseded = true;
    }
  }

  // Told once per op this seat sent, when it stops pending: echoed, without effect (`ignored`), refused, or never
  // answered. An undo or redo op that does not apply ends its step ([UNDO-11], [UNDO-14]); one discarded from the
  // outbox gives its source step back without a notice ([SYNC-16h]).
  function settled(op: { op_id: string }, { refusal, unsent, ignored = false }: Outcome, discarded = false): void {
    const step = steps.get(op.op_id);
    if (!step) {
      return;
    }

    steps.delete(op.op_id);
    step.awaiting.delete(op.op_id);

    if (discarded) {
      if (!step.source?.landed.superseded) {
        restoreSource(step);
      }
      step.discarded = true;
    } else if (!step.byAction && !step.discarded && (refusal !== null || unsent || ignored)) {
      step.discarded = true;
      if (ignored) {
        onDiscarded();
      }
    }

    finish(step);
  }

  function undo(): void {
    replay(undoList, redoList);
  }

  function redo(): void {
    replay(redoList, undoList);
  }

  // Waits for an undo or redo already under way, so only one replay is sent at a time. An action whose op has not
  // answered yet is not a step in the list and does not hold up a replay ([SYNC-16h]).
  function replay(from: StepList, into: StepList): void {
    if (from.steps.length === 0 || [...inFlight].some((step) => !step.byAction)) {
      return;
    }

    const source = from.steps.pop()!;
    if (source.superseded) {
      onChange();
      onDiscarded();
      return;
    }

    const step = newStep(into);
    step.source = { list: from, landed: source };
    const op = batched([...source.records].reverse().flatMap(inverseOps));
    if (op) {
      const opId = send(op);
      step.awaiting.add(opId);
      steps.set(opId, step);
    }

    onChange();
    finish(step);
  }

  // Puts the step an undo or redo took back where it belongs, with a fresh serial so later actions land ahead of
  // it and leave it available ([SYNC-16h]).
  function restoreSource(step: Step): void {
    const source = step.source;
    if (!source) {
      return;
    }

    step.source = undefined;
    const landed: LandedStep = { ...source.landed, serial: started++ };
    source.list.steps.splice(lastIndexBefore(source.list.steps, landed.serial) + 1, 0, landed);
  }

  function finish(step: Step): void {
    if (step.open || step.awaiting.size > 0) {
      return;
    }

    inFlight.delete(step);

    if (!step.discarded && step.records.length > 0) {
      land(step);
    }

    onChange();
  }

  function land(step: Step): void {
    const list = step.into;
    if (step.serial < list.floor) {
      return;
    }

    if (step.byAction) {
      raiseFloor(redoList, step.serial);
    }

    const at = lastIndexBefore(list.steps, step.serial) + 1;
    list.steps.splice(at, 0, { serial: step.serial, records: step.records, superseded: step.superseded });

    if (list.steps.length > limit) {
      list.steps.splice(0, list.steps.length - limit);
    }
  }

  function raiseFloor(list: StepList, floor: number): void {
    list.floor = Math.max(list.floor, floor);
    list.steps = list.steps.filter((landed) => landed.serial >= list.floor);
  }

  function clear(): void {
    for (const step of inFlight) {
      if (!step.byAction) {
        step.discarded = true;
      }
    }

    raiseFloor(undoList, started);
    raiseFloor(redoList, started);
    onChange();
  }

  return {
    action,
    observe,
    settled,
    undo,
    redo,
    clear,
    supersedeAll,
    undoDepth: () => undoList.steps.length,
    redoDepth: () => redoList.steps.length,
  };
}

function lastIndexBefore(steps: readonly LandedStep[], serial: number): number {
  for (let index = steps.length - 1; index >= 0; index--) {
    if (steps[index]!.serial < serial) {
      return index;
    }
  }

  return -1;
}

// The records of an op event, one per op it applied: each op as applied, its target as it was just before, and each
// of its effects with the object that effect changed as it was just before. The ops of a batch apply one after the
// other, so each is recorded against the objects the ops before it left.
export function recordsOf(event: OpEvent, objects: Objects): OpRecord[] {
  const applied = appliedOps(event);
  if (applied.length === 1) {
    return [recordOf(applied[0]!, objects)];
  }

  const scratch = new Map(objects);

  return applied.map((each) => {
    const record = recordOf(each, scratch);
    applyToObjects(scratch, each.op, each.effects, each.deleted);

    return record;
  });
}

export function recordOf(applied: { op: AppliedOp; effects?: readonly Effect[]; deleted?: readonly string[] }, objects: Objects): OpRecord {
  const { op, effects, deleted } = applied;
  const target = op.type === "add" ? undefined : "id" in op ? objects.get(op.id) : undefined;
  const deletedBefore = (deleted ?? []).flatMap((id) => {
    const child = objects.get(id);
    return child ? [structuredClone(child)] : [];
  });

  return {
    op: structuredClone(op),
    before: target ? structuredClone(target) : null,
    effects: (effects ?? []).map((effect) => ({ ...structuredClone(effect), before: structuredClone(objects.get(effect.id) ?? null) })),
    ...(deleted?.length ? { deleted: [...deleted], deletedBefore } : {}),
  };
}

// The ids of the objects some op events or records changed: each op's target, each of its effects' and each delete's
// deleted children, every op of a batch counted ([UNDO-14]). A `clear` or `meta` op changes no object by id.
export function changedIds(events: readonly { op: Op | AppliedOp; effects?: readonly Effect[]; deleted?: readonly string[] }[]): string[] {
  return events.flatMap(appliedOps).flatMap(({ op, effects, deleted }) => {
    const target = op.type === "add" ? [op.object.id] : "id" in op && op.id ? [op.id] : [];

    return [...target, ...effects.map((effect) => effect.id), ...(deleted ?? [])];
  });
}

// The ops that take one record's op back ([UNDO-5], [UNDO-6], [UNDO-7]). A delete's children are added back after
// their parent, its lines after the objects they may attach to, and before its effects restore each freed line end
// ([UNDO-7d], [UNDO-7c]).
export function inverseOps(record: OpRecord): ObjectOpDraft[] {
  const { op, before } = record;

  switch (op.type) {
    case "add":
      return [{ type: "delete", id: op.object.id }];

    case "update":
      return before ? [updateOf(before, restoredFields(before, op.patch))] : [];

    case "delete":
      return before
        ? [
            { type: "add", object: before },
            ...linesLast(record.deletedBefore ?? []).map((object) => ({ type: "add" as const, object })),
            ...record.effects.filter((effect) => effect.before && !record.deleted?.includes(effect.id)).map(restoredEffect),
          ]
        : [];
  }

  return [];
}

function linesLast(objects: readonly BoardObject[]): BoardObject[] {
  return [...objects.filter((object) => object.kind !== "line"), ...objects.filter((object) => object.kind === "line")];
}

function restoredEffect(effect: RecordedEffect): ObjectOpDraft {
  return updateOf(effect.before!, restoredFields(effect.before!, effect.patch));
}

function restoredFields(before: BoardObject, patch: ObjectPatch): ObjectPatch {
  const fields = before as unknown as Record<string, unknown>;

  return Object.fromEntries(Object.keys(patch).map((field) => [field, structuredClone(fields[field] ?? null)]));
}
