// Keeps this seat's copy of the chamber in step with the server: the committed model, the op queue, the undo history
// and the event stream. It turns them into events and knows nothing of previews, the selection or rendering.

import { batched } from "../domain/batch";
import type { Objects } from "../domain/geometry";
import { createHistory } from "../domain/history";
import type { History, StepObject } from "../domain/history";
import { applyOpEvent, applyPresence, applySnapshot, createModel, ownName } from "../domain/model";
import type { Model } from "../domain/model";
import { createOutbox, keepEventStream, postName, postSignal, uploadImage } from "../domain/sync";
import type { Fetch, Outbox, Outcome, StreamKeeper, Upload } from "../domain/sync";
import { cleanedOp, cleanName } from "../domain/text-cleaning";
import type { BeckonEvent, BeckonTarget, ChamberMeta, ObjectOpDraft, OpDraft, OpEvent, Peer, Presence, Snapshot, SubmittedOp } from "../domain/wire";
import { createEmitter } from "./emitter";
import type { Listenable } from "./emitter";

export const SESSION_REFUSAL = "invalid_session";

// What a seat calls an edit refused while the event stream is down or resyncing ([SYNC-15]).
export const EDITS_PAUSED = "edits_paused";

// What a seat calls a beckon the server refused or never answered ([BECKON-9d]).
export const BECKON_FAILED = "beckon_failed";

// A single post the server left unanswered may be a passing glitch; a second in a row means the connection is lost
// even if the event stream looks open ([SYNC-14], [SYNC-14b]).
const UNANSWERED_POSTS_TO_DROP = 2;

// The state of the event stream: `disconnected` while it is down, and `resyncing` from its return until the
// snapshot arrives.
export type Connection = "connecting" | "connected" | "disconnected" | "resyncing";

export interface Refused {
  code: string;
}

// `peersBefore` is the roster before the presence applied to it; `clientId` is this seat's own.
export interface PresenceChanged {
  presence: Presence;
  peersBefore: readonly Peer[];
  clientId: string;
}

// `peers` is the roster at the op's arrival.
export interface OpApplied {
  event: OpEvent;
  before: Objects;
  after: Objects;
  own: boolean;
  peers: readonly Peer[];
}

// An op this seat sent stopped pending: echoed, refused or never sent.
export interface Settled {
  op: SubmittedOp;
  outcome: Required<Outcome>;
}

// `ownName` is the name this seat holds once the snapshot applied.
export interface SnapshotApplied {
  ownName: string;
}

// The committed objects a snapshot replaced, and those it brought.
export interface ObjectsReplaced {
  before: Objects;
  after: Objects;
}

export class Sync {
  readonly model: Model = createModel();

  connection = $state<Connection>("connecting");
  meta = $state.raw<ChamberMeta>(this.model.meta);
  peers = $state.raw<Peer[]>([]);
  // The server no longer accepts this seat's session ([CHAM-6b]).
  sessionEnded = $state(false);

  private readonly snapshots = createEmitter<SnapshotApplied>();
  private readonly objectsReplaced = createEmitter<ObjectsReplaced>();
  private readonly opsApplied = createEmitter<OpApplied>();
  private readonly opsIssued = createEmitter<SubmittedOp>();
  private readonly opsSettled = createEmitter<Settled>();
  private readonly presenceChanges = createEmitter<PresenceChanged>();
  private readonly refusals = createEmitter<Refused>();
  private readonly beckonsArrived = createEmitter<BeckonEvent>();

  readonly snapshot: Listenable<SnapshotApplied> = this.snapshots;
  // Each snapshot's objects as they replace the model's, before any op of this seat it holds settles.
  readonly replaced: Listenable<ObjectsReplaced> = this.objectsReplaced;
  readonly opApplied: Listenable<OpApplied> = this.opsApplied;
  // Each op this seat issues, as it joins the queue.
  readonly issued: Listenable<SubmittedOp> = this.opsIssued;
  readonly settled: Listenable<Settled> = this.opsSettled;
  readonly presence: Listenable<PresenceChanged> = this.presenceChanges;
  readonly refused: Listenable<Refused> = this.refusals;
  // Another member's beckon ([BECKON-6]).
  readonly beckoned: Listenable<BeckonEvent> = this.beckonsArrived;

  private readonly chamberPath: string;
  private readonly fetch: Fetch;
  private readonly outbox: Outbox;
  private readonly history: History;
  private stream: StreamKeeper | null = null;
  private closed = false;

  constructor(chamberPath: string, fetch: Fetch) {
    this.chamberPath = chamberPath;
    this.fetch = fetch;
    this.outbox = createOutbox(`${chamberPath}/ops`, (op, outcome) => this.opSettled(op, outcome), {
      fetch,
      unanswered: (inRow) => this.postsUnanswered(inRow),
    });
    this.history = createHistory({ send: (op) => this.issue(op) });
  }

  // Edits are paused while the event stream is down or resyncing, until the resync snapshot applies ([SYNC-15],
  // [SYNC-15b]); an op the server has not answered does not pause them ([SYNC-15e]).
  get editsPaused(): boolean {
    return this.connection === "disconnected" || this.connection === "resyncing";
  }

  // Sends `op`: its id, or null when it was refused because edits are paused.
  submit(op: OpDraft): string | null {
    if (this.refusedWhilePaused()) {
      return null;
    }

    return this.issue(op);
  }

  // The ops of one user action, sent as one op and recorded as one undo step ([SYNC-12], [UNDO-3]); null when
  // there are none or edits are paused.
  submitAction(ops: readonly ObjectOpDraft[]): string | null {
    const op = batched(ops);
    if (op === null || this.refusedWhilePaused()) {
      return null;
    }

    const opId = this.issue(op);
    this.history.action(opId);

    return opId;
  }

  // Sends a change to the chamber's meta: whether it was sent.
  submitMeta(patch: Partial<ChamberMeta>): boolean {
    return this.submit({ type: "meta", patch }) !== null;
  }

  // Undo and redo send a revert ([UNDO-4]), but do nothing while this seat's outbox holds an op other than a `meta`,
  // which the server would count as a later change to the step's objects ([UNDO-19]), or while `unissued` says this
  // seat holds an edit it has yet to issue ([UNDO-21]).
  undo(unissued = false): void {
    if (!this.refusedWhilePaused() && !unissued && !this.outboxHoldsEdit()) {
      this.history.undo();
    }
  }

  redo(unissued = false): void {
    if (!this.refusedWhilePaused() && !unissued && !this.outboxHoldsEdit()) {
      this.history.redo();
    }
  }

  undoDepth(): number {
    return this.history.undoDepth();
  }

  redoDepth(): number {
    return this.history.redoDepth();
  }

  // The objects of the step that this seat's revert `opId` reverts, with how the step's op changed each ([UI-71h]);
  // none for any other op.
  reverting(opId: string): readonly StepObject[] {
    return this.history.reverting(opId);
  }

  // Asks the server to give this seat `name`: null once taken, or the refusal's code.
  rename(name: string): Promise<string | null> {
    return postName(`${this.chamberPath}/name`, cleanName(name), this.fetch);
  }

  // Sends a beckon, even while edits are paused, since it is no edit ([BECKON-14]): whether the server accepted it.
  // A refusal or a failure to reach the server is announced as one notice ([BECKON-9d]); a refused session also ends
  // this seat's session ([CHAM-6b]).
  async beckon(target: BeckonTarget): Promise<boolean> {
    const refusal = await postSignal(`${this.chamberPath}/signals`, { type: "beckon", target }, this.fetch);
    if (this.closed) {
      return false;
    }

    if (refusal !== null) {
      this.refuse(BECKON_FAILED);
      if (refusal === SESSION_REFUSAL) {
        this.sessionEnded = true;
      }
    }

    return refusal === null;
  }

  // Uploads an image's bytes to the chamber ([API-1]); while edits are paused nothing is sent and the upload is
  // refused, for the caller to announce. `signal` aborts the request ([UI-5i]).
  upload(file: Blob, signal?: AbortSignal): Promise<Upload> {
    if (this.editsPaused) {
      return Promise.resolve({ refusal: EDITS_PAUSED });
    }

    return uploadImage(`${this.chamberPath}/img`, file, this.fetch, signal);
  }

  // A refusal is announced, and a refused session ends this seat's session ([CHAM-6b]).
  refuse(code: string): void {
    this.refusals.emit({ code });

    if (code === SESSION_REFUSAL) {
      this.sessionEnded = true;
    }
  }

  // Keeps the event stream open; the chamber stays as last known while it is down ([SYNC-6], [SYNC-9b]).
  connect(): void {
    if (this.closed) {
      return;
    }

    this.stream = keepEventStream(
      `${this.chamberPath}/events`,
      {
        snapshot: (snapshot) => this.unlessClosed(() => this.snapshotArrived(snapshot)),
        presence: (presence) => this.unlessClosed(() => this.presenceArrived(presence)),
        op: (event) => this.unlessClosed(() => this.opArrived(event)),
        beckon: (beckon) => this.unlessClosed(() => this.beckonsArrived.emit(beckon)),
      },
      {
        opened: () => {
          this.outbox.resendNow();
          if (this.connection === "disconnected") {
            this.connection = "resyncing";
          }
        },
        disconnected: () => {
          this.connection = "disconnected";
        },
        refused: () => {
          this.sessionEnded = true;
        },
        fetch: this.fetch,
      },
    );
  }

  // Closes the event stream for good and stops any reconnect; a closed sync takes in and announces nothing more, and
  // posts no op it has not posted yet.
  close(): void {
    this.closed = true;
    this.stream?.close();
    this.outbox.close();
  }

  // Frames already read are still dispatched after a listener closes the sync, so each is checked as it comes.
  private unlessClosed(arrived: () => void): void {
    if (!this.closed) {
      arrived();
    }
  }

  // A resync keeps the undo history: the server judges each step when it is undone or redone ([UNDO-20]).
  private snapshotArrived(snapshot: Snapshot): void {
    const before = this.model.objects;
    applySnapshot(this.model, snapshot);
    this.meta = this.model.meta;
    this.objectsReplaced.emit({ before, after: this.model.objects });
    this.outbox.resync(snapshot.seq);
    this.peers = this.model.peers;
    this.connection = "connected";
    this.snapshots.emit({ ownName: ownName(this.model) });
  }

  private presenceArrived(presence: Presence): void {
    const peersBefore = this.model.peers;

    applyPresence(this.model, presence);
    this.peers = this.model.peers;
    this.presenceChanges.emit({ presence, peersBefore, clientId: this.model.clientId });
  }

  private opArrived(event: OpEvent): void {
    this.history.applied(event);
    const before = new Map(this.model.objects);
    applyOpEvent(this.model, event);
    this.meta = this.model.meta;

    const own = event.client_id === this.model.clientId;
    this.opsApplied.emit({ event, before, after: this.model.objects, own, peers: this.model.peers });
    this.outbox.acknowledge(event.op.op_id);
  }

  private opSettled(op: SubmittedOp, outcome: Required<Outcome>): void {
    if (this.closed) {
      return;
    }

    this.history.settled(op, outcome.seq);

    if (outcome.refusal !== null) {
      this.refuse(outcome.refusal);
    }

    this.opsSettled.emit({ op, outcome });
  }

  // Queues `op` and tells who listens that it was issued, unless the queue no longer takes ops.
  private issue(op: OpDraft): string {
    const opId = this.outbox.submit(cleanedOp(op));
    const queued = this.outbox.outboxOps().find((pending) => pending.op_id === opId);
    if (queued) {
      this.opsIssued.emit(queued);
    }

    return opId;
  }

  private outboxHoldsEdit(): boolean {
    return this.outbox.outboxOps().some((op) => op.type !== "meta");
  }

  // Whether edits are paused, announcing the refusal when they are.
  private refusedWhilePaused(): boolean {
    if (this.editsPaused) {
      this.refuse(EDITS_PAUSED);
    }

    return this.editsPaused;
  }

  // The stream is dropped once per run of unanswered posts, and reopened to resync from a fresh snapshot.
  private postsUnanswered(inRow: number): void {
    if (inRow === UNANSWERED_POSTS_TO_DROP) {
      this.stream?.drop();
    }
  }
}
