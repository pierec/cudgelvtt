// This tab's undo history ([UNDO-1]): steps of applied ops, undone and redone by sending ordinary ops ([UNDO-4]).
//
// A step is the list of records of the ops one user action applied, in the order they applied ([UNDO-3]). A record
// holds the op as applied and the target as it was just before, which is what its inverse is built from. Undoing a
// step sends the inverses of its records in reverse order, one at a time; the ops of that undo are recorded as they
// apply, and their records form the step that redo sends the inverses of in turn, so redo restores the original
// order ([UNDO-3b]) and an undo after a redo again restores what was there just before ([UNDO-6]).

export const HISTORY_LIMIT = 100;

// `send(op)` submits an op and returns its op id; `onChange()` is told whenever either list changes length.
//
// Each step is numbered when it starts, and lands in its list in that order, so a step that finishes late still sits
// where it began. Each list also has a floor: a step that started below it lands nowhere, which is how a user action
// empties the redo list ([UNDO-8b]) and a clear empties both ([UNDO-12b]) even of steps still in flight.
export function createHistory({ send, onChange = () => {}, limit = HISTORY_LIMIT }) {
  const undoList = { steps: [], floor: 0 };
  const redoList = { steps: [], floor: 0 };
  const steps = new Map();
  const inFlight = new Set();
  let started = 0;
  let collecting = null;

  function newStep(into, pending, { open = false, byAction = false } = {}) {
    const step = { serial: started++, into, pending, outbox: [], records: [], awaiting: new Set(), discarded: false, open, byAction };
    inFlight.add(step);

    return step;
  }

  // An op sent for a user action; every op sent within the same task belongs to the same action.
  function action(opId) {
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

  // Told of every op event before the model applies it, with the model's objects as they still are.
  function observe(event, objects) {
    const step = steps.get(event.op.op_id);
    if (step) {
      step.records.push(recordOf(event, objects));
    }
  }

  // Told once per op this tab sent, when it stops pending: echoed, without effect, refused, or never answered.
  function settled(op, { refusal, unsent }) {
    const step = steps.get(op.op_id);
    if (!step) {
      return;
    }

    steps.delete(op.op_id);
    step.awaiting.delete(op.op_id);

    if (!step.byAction && (refusal !== null || unsent)) {
      discard(step);
    }

    sendNextOf(step);
    finish(step);
  }

  function undo() {
    replay(undoList, redoList);
  }

  function redo() {
    replay(redoList, undoList);
  }

  // Waits for every step under way, so it always takes back the latest step there is.
  function replay(from, into) {
    if (inFlight.size > 0 || from.steps.length === 0) {
      return;
    }

    const source = from.steps.pop();
    const step = newStep(into, [...source.records]);
    onChange();
    sendNextOf(step);
    finish(step);
  }

  // Ops go one at a time, each once the one before has settled, so a refusal stops the rest ([UNDO-11]).
  function sendNextOf(step) {
    while (step.awaiting.size === 0 && step.outbox.length === 0 && step.pending.length > 0) {
      step.outbox.push(...inverseOps(step.pending.pop()));
    }

    if (step.awaiting.size > 0 || step.outbox.length === 0) {
      return;
    }

    const opId = send(step.outbox.shift());
    step.awaiting.add(opId);
    steps.set(opId, step);
  }

  function discard(step) {
    step.discarded = true;
    step.pending = [];
    step.outbox = [];
  }

  function finish(step) {
    if (step.open || step.awaiting.size > 0 || step.outbox.length > 0 || step.pending.length > 0) {
      return;
    }

    inFlight.delete(step);

    if (!step.discarded && step.records.length > 0) {
      land(step);
    }

    onChange();
  }

  function land(step) {
    const list = step.into;
    if (step.serial < list.floor) {
      return;
    }

    if (step.byAction) {
      raiseFloor(redoList, step.serial);
    }

    const at = list.steps.findLastIndex((landed) => landed.serial < step.serial) + 1;
    list.steps.splice(at, 0, { serial: step.serial, records: step.records });

    if (list.steps.length > limit) {
      list.steps.splice(0, list.steps.length - limit);
    }
  }

  function raiseFloor(list, floor) {
    list.floor = Math.max(list.floor, floor);
    list.steps = list.steps.filter((landed) => landed.serial >= list.floor);
  }

  function clear() {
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
    undoDepth: () => undoList.steps.length,
    redoDepth: () => redoList.steps.length,
  };
}

export function recordOf(event, objects) {
  const { op, effects } = event;
  const target = op.type === "add" ? undefined : objects.get(op.id);

  return {
    op: structuredClone(op),
    before: target ? structuredClone(target) : null,
    effects: structuredClone(effects ?? []),
  };
}

// The ops that take one record's op back ([UNDO-5], [UNDO-6], [UNDO-7]).
export function inverseOps(record) {
  const { op, before } = record;

  switch (op.type) {
    case "add":
      return [{ type: "delete", id: op.object.id }];

    case "update":
      return before ? [{ type: "update", id: op.id, patch: restoredFields(before, op.patch) }] : [];

    case "delete":
      return before ? [{ type: "add", object: before }] : [];
  }

  return [];
}

function restoredFields(before, patch) {
  return Object.fromEntries(Object.keys(patch).map((field) => [field, structuredClone(before[field] ?? null)]));
}
