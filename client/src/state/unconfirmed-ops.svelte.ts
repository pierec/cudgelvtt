// The ops this seat issued that the server has not confirmed ([UI-70]): an op is unconfirmed from
// `UNCONFIRMED_AFTER_MS` after it was issued until it settles, so one confirmed sooner is never unconfirmed ([UI-70b]).

import type { SubmittedOp } from "../domain/wire";
import type { Timer } from "./ports";
import { unsubscribeAll } from "./emitter";
import type { Unsubscribe } from "./emitter";
import type { Sync } from "./sync.svelte";

export const UNCONFIRMED_AFTER_MS = 500;

export type UnconfirmedOpsSync = Pick<Sync, "issued" | "settled">;

export class UnconfirmedOps {
  // In the order issued.
  #ops = $state.raw<readonly SubmittedOp[]>([]);

  private readonly timer: Timer;
  // Each issued op not yet unconfirmed, with what stops its count.
  private readonly counting = new Map<string, () => void>();
  private readonly unsubscribe: Unsubscribe;

  constructor(sync: UnconfirmedOpsSync, timer: Timer) {
    this.timer = timer;
    this.unsubscribe = unsubscribeAll([sync.issued.on((op) => this.issued(op)), sync.settled.on(({ op }) => this.settled(op.op_id))]);
  }

  get ops(): readonly SubmittedOp[] {
    return this.#ops;
  }

  get count(): number {
    return this.#ops.length;
  }

  // Stops every count and no longer hears the sync.
  dispose(): void {
    this.unsubscribe();

    for (const stop of this.counting.values()) {
      stop();
    }

    this.counting.clear();
  }

  private issued(op: SubmittedOp): void {
    this.counting.set(
      op.op_id,
      this.timer(() => this.overdue(op), UNCONFIRMED_AFTER_MS),
    );
  }

  private overdue(op: SubmittedOp): void {
    this.counting.delete(op.op_id);
    this.#ops = [...this.#ops, op];
  }

  private settled(opId: string): void {
    this.counting.get(opId)?.();
    this.counting.delete(opId);

    if (this.#ops.some((op) => op.op_id === opId)) {
      this.#ops = this.#ops.filter((op) => op.op_id !== opId);
    }
  }
}
