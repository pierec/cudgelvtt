import { describe, expect, it } from "vitest";

import type { SubmittedOp } from "../src/domain/wire";
import { createEmitter } from "../src/state/emitter";
import type { Settled } from "../src/state/sync.svelte";
import { UNCONFIRMED_AFTER_MS, UnconfirmedOps } from "../src/state/unconfirmed-ops.svelte";

const NOT_REFUSED = { refusal: null, unsent: false, ignored: false, seq: null };

function clock() {
  const due = new Map<() => void, number>();

  return {
    timer: (run: () => void, ms: number) => {
      due.set(run, ms);

      return () => void due.delete(run);
    },
    elapse: () => {
      for (const run of [...due.keys()]) {
        due.delete(run);
        run();
      }
    },
    due,
  };
}

function unconfirmedOps() {
  const issued = createEmitter<SubmittedOp>();
  const settled = createEmitter<Settled>();
  const time = clock();
  const ops = new UnconfirmedOps({ issued, settled }, time.timer);
  const op = (opId: string): SubmittedOp => ({ op_id: opId, type: "delete", id: opId });

  return { issued, settled, time, ops, op };
}

describe("unconfirmed ops", () => {
  it("counts an op as unconfirmed once it was issued 500 ms ago", () => {
    const { issued, time, ops, op } = unconfirmedOps();

    issued.emit(op("a"));

    expect([...time.due.values()]).toEqual([UNCONFIRMED_AFTER_MS]);
    expect(UNCONFIRMED_AFTER_MS).toBe(500);
    expect(ops.count).toBe(0);

    time.elapse();

    expect(ops.ops.map((each) => each.op_id)).toEqual(["a"]);
    expect(ops.count).toBe(1);
  });

  it("never counts an op settled within 500 ms", () => {
    const { issued, settled, time, ops, op } = unconfirmedOps();

    issued.emit(op("a"));
    settled.emit({ op: op("a"), outcome: NOT_REFUSED });

    expect(time.due.size).toBe(0);
    expect(ops.count).toBe(0);
  });

  it("stops counting an op once it is echoed or refused, keeping the others", () => {
    const { issued, settled, time, ops, op } = unconfirmedOps();

    issued.emit(op("a"));
    issued.emit(op("b"));
    time.elapse();
    settled.emit({ op: op("a"), outcome: { ...NOT_REFUSED, refusal: "invalid_op" } });

    expect(ops.ops.map((each) => each.op_id)).toEqual(["b"]);
  });

  it("stops its counts and hears nothing once disposed", () => {
    const { issued, time, ops, op } = unconfirmedOps();

    issued.emit(op("a"));
    ops.dispose();
    issued.emit(op("b"));

    expect(time.due.size).toBe(0);
    expect(ops.count).toBe(0);
  });
});
