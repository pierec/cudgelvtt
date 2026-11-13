// This tab's undo history ([UNDO-1]): steps of applied ops, undone and redone by sending ordinary ops ([UNDO-4]).
//
// A step is the list of records of the ops one user action applied, in the order they applied ([UNDO-3]). A record
// holds the op as applied and the objects it changed as they were just before, which is what its inverse is built
// from. Undoing a step sends the inverses of its records in reverse order, one at a time; the ops of that undo are
// recorded as they apply, and their records form the step that redo sends the inverses of in turn, so redo restores
// the original order ([UNDO-3b]).
//
// Undo never overwrites another member's edit ([UNDO-14]): a step is superseded once an op from anywhere but this tab
// changes an object the step changed, and a superseded step is discarded unsent. So an inverse can restore what was
// there before without looking at the board: nobody has changed it since.

import type { Objects } from "./geometry";
import type { BoardObject, Effect, ObjectPatch, Op, OpDraft, OpEvent } from "./wire";

export const HISTORY_LIMIT = 100;

export interface RecordedEffect extends Effect {
  before: BoardObject | null;
}

// An applied op and what it changed, as it was just before.
export interface OpRecord {
  op: Op;
  before: BoardObject | null;
  effects: RecordedEffect[];
}

// How an op this tab sent stopped pending; see `createOpQueue`.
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
  settled(op: { op_id: string }, outcome: Outcome): void;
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
  pending: OpRecord[];
  outbox: OpDraft[];
  records: OpRecord[];
  awaiting: Set<string>;
  discarded: boolean;
  superseded: boolean;
  open: boolean;
  byAction: boolean;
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

  function newStep(into: StepList, pending: OpRecord[], { open = false, byAction = false } = {}): Step {
    const step: Step = { serial: started++, into, pending, outbox: [], records: [], awaiting: new Set(), discarded: false, superseded: false, open, byAction };
    inFlight.add(step);

    return step;
  }

  // An op sent for a user action; every op sent within the same task belongs to the same action.
  function action(opId: string): void {
    if (!collecting) {
      collecting = newStep(undoList, [], { open: true, byAction: true });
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

  // Told of every op event before the model applies it, with the model's objects as they still are. An op this tab
  // sent is recorded in its step; any other supersedes every step that changed or is about to change one of the
  // same objects.
  function observe(event: OpEvent, objects: Objects): void {
    const step = steps.get(event.op.op_id);
    if (step) {
      step.records.push(recordOf(event, objects));
      return;
    }

    const touched = new Set(changedIds([event]));
    const overlaps = (ids: string[]): boolean => ids.some((id) => touched.has(id));

    for (const candidate of [...inFlight, ...undoList.steps, ...redoList.steps]) {
      if (isReplaying(candidate) && overlaps(unsentIds(candidate))) {
        stopSuperseded(candidate);
      } else if (overlaps(changedIds(candidate.records))) {
        candidate.superseded = true;
      }
    }
  }

  // Told when this tab may have missed op events, as on a resync: no step can be trusted not to be touched.
  function supersedeAll(): void {
    for (const candidate of [...inFlight, ...undoList.steps, ...redoList.steps]) {
      if (isReplaying(candidate) && unsentIds(candidate).length > 0) {
        stopSuperseded(candidate);
      } else {
        candidate.superseded = true;
      }
    }
  }

  function isReplaying(step: Step | LandedStep): step is Step {
    return inFlight.has(step as Step) && !(step as Step).byAction && !(step as Step).discarded;
  }

  // A replay that would go on to change an object someone else has changed sends nothing more ([UNDO-14]).
  function stopSuperseded(step: Step): void {
    discard(step);
    onDiscarded();
  }

  // Told once per op this tab sent, when it stops pending: echoed, without effect (`ignored`), refused, or never
  // answered. An undo or redo op that does not apply ends its step ([UNDO-11], [UNDO-14]).
  function settled(op: { op_id: string }, { refusal, unsent, ignored = false }: Outcome): void {
    const step = steps.get(op.op_id);
    if (!step) {
      return;
    }

    steps.delete(op.op_id);
    step.awaiting.delete(op.op_id);

    if (!step.byAction && !step.discarded && (refusal !== null || unsent || ignored)) {
      discard(step);
      if (ignored) {
        onDiscarded();
      }
    }

    sendNextOf(step);
    finish(step);
  }

  function undo(): void {
    replay(undoList, redoList);
  }

  function redo(): void {
    replay(redoList, undoList);
  }

  // Waits for every step under way, so it always takes back the latest step there is.
  function replay(from: StepList, into: StepList): void {
    if (inFlight.size > 0 || from.steps.length === 0) {
      return;
    }

    const source = from.steps.pop()!;
    if (source.superseded) {
      onChange();
      onDiscarded();
      return;
    }

    const step = newStep(into, [...source.records]);
    onChange();
    sendNextOf(step);
    finish(step);
  }

  // Ops go one at a time, each once the one before has settled, so a refusal stops the rest ([UNDO-11]).
  function sendNextOf(step: Step): void {
    while (step.awaiting.size === 0 && step.outbox.length === 0 && step.pending.length > 0) {
      step.outbox.push(...inverseOps(step.pending.pop()!));
    }

    if (step.awaiting.size > 0 || step.outbox.length === 0) {
      return;
    }

    const opId = send(step.outbox.shift()!);
    step.awaiting.add(opId);
    steps.set(opId, step);
  }

  function discard(step: Step): void {
    step.discarded = true;
    step.pending = [];
    step.outbox = [];
  }

  function finish(step: Step): void {
    if (step.open || step.awaiting.size > 0 || step.outbox.length > 0 || step.pending.length > 0) {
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
        discard(step);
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

// The record of an op event: the op as applied, its target as it was just before, and each of its effects with the
// object that effect changed as it was just before.
export function recordOf(event: { op: Op; effects?: readonly Effect[] }, objects: Objects): OpRecord {
  const { op, effects } = event;
  const target = op.type === "add" ? undefined : "id" in op ? objects.get(op.id) : undefined;

  return {
    op: structuredClone(op),
    before: target ? structuredClone(target) : null,
    effects: (effects ?? []).map((effect) => ({ ...structuredClone(effect), before: structuredClone(objects.get(effect.id) ?? null) })),
  };
}

// The ids of the objects some op events or records changed: each op's target and each of its effects' ([UNDO-14]).
// A `clear` or `meta` op changes no object by id.
export function changedIds(events: readonly { op: OpDraft; effects?: readonly Effect[] }[]): string[] {
  return events.flatMap(({ op, effects }) => {
    const target = op.type === "add" ? [op.object.id] : "id" in op && op.id ? [op.id] : [];

    return [...target, ...(effects ?? []).map((effect) => effect.id)];
  });
}

// The objects a replay has still to change: those of the records it has not taken back yet and of the ops it has not
// sent yet.
function unsentIds(step: Step): string[] {
  return [...changedIds(step.pending), ...changedIds(step.outbox.map((op) => ({ op, effects: [] })))];
}

// The ops that take one record's op back ([UNDO-5], [UNDO-6], [UNDO-7]). A delete's effects are taken back too, which
// puts each child back into the re-added room where it is in the world ([UNDO-7b]) and attaches each freed line end
// again ([UNDO-7c]).
export function inverseOps(record: OpRecord): OpDraft[] {
  const { op, before } = record;

  switch (op.type) {
    case "add":
      return [{ type: "delete", id: op.object.id }];

    case "update":
      return before ? [{ type: "update", id: op.id, patch: restoredFields(before, op.patch) }] : [];

    case "delete":
      return before ? [{ type: "add", object: before }, ...record.effects.filter((effect) => effect.before).map(restoredEffect)] : [];
  }

  return [];
}

function restoredEffect(effect: RecordedEffect): OpDraft {
  return { type: "update", id: effect.id, patch: restoredFields(effect.before!, effect.patch) };
}

function restoredFields(before: BoardObject, patch: ObjectPatch): ObjectPatch {
  const fields = before as unknown as Record<string, unknown>;

  return Object.fromEntries(Object.keys(patch).map((field) => [field, structuredClone(fields[field] ?? null)]));
}
