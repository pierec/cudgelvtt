// The wire: the event stream read through fetch, and the queue of ops awaiting their echo.
//
// Every request goes through a `Fetch`, by default the global `fetch` as it stands when the request is made, so a
// wrapper installed after this module loaded still sees every op, upload and event stream.

import { isFilledContainer } from "./wire";
import type { BeckonEvent, MemberSignal, ObjectPatch, OpDraft, OpEvent, Presence, Snapshot, SubmittedOp, UploadedImage } from "./wire";

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export const globalFetch: Fetch = (input, init) => globalThis.fetch(input, init);

const FRAME_END = "\n\n";

export const RECONNECT_DELAYS_MS: readonly number[] = [250, 500, 1000, 2000, 4000];

const UNAUTHORIZED = 401;

export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;

  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export interface StreamHandlers {
  snapshot?: (snapshot: Snapshot) => void;
  op?: (event: OpEvent) => void;
  presence?: (presence: Presence) => void;
  beckon?: (beckon: BeckonEvent) => void;
}

// The server refused the event stream with `status`.
export class StreamRefused extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`event stream refused: ${status}`);
    this.status = status;
  }
}

export interface StreamOptions {
  opened?: () => void;
  signal?: AbortSignal;
  fetch?: Fetch;
}

// Resolves when the server ends the stream; rejects when it refuses, with a `StreamRefused` carrying its `status`, or
// when the connection fails or `signal` aborts it. `opened()` is told once the server accepts the stream, before any
// event arrives.
export async function readEventStream(url: string, handlers: StreamHandlers, { opened = () => {}, signal, fetch = globalFetch }: StreamOptions = {}): Promise<void> {
  const response = await fetch(url, { headers: { Accept: "text/event-stream" }, signal });
  if (!response.ok || !response.body) {
    throw new StreamRefused(response.status);
  }

  opened();

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const unread = new UnreadText();

  for (;;) {
    const { value, done } = await reader.read();
    if (done) {
      return;
    }

    const read = decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
    if (!unread.add(read)) {
      continue;
    }

    let buffered = unread.take();
    let end;
    while ((end = buffered.indexOf(FRAME_END)) >= 0) {
      dispatchFrame(buffered.slice(0, end), handlers);
      buffered = buffered.slice(end + FRAME_END.length);
    }

    unread.add(buffered);
  }
}

// The text read since the last frame ended, kept in pieces and joined only once a frame may end in it, so a frame read
// in many pieces, as a large revert's is ([SYNC-9d]), is copied once rather than once per piece.
class UnreadText {
  private pieces: string[] = [];
  private endsInNewline = false;

  // Adds `text`: whether a frame may now end, with a frame end in `text` or across its start.
  add(text: string): boolean {
    const mayEnd = text.includes(FRAME_END) || (this.endsInNewline && text.startsWith("\n"));

    if (text.length > 0) {
      this.pieces.push(text);
      this.endsInNewline = text.endsWith("\n");
    }

    return mayEnd;
  }

  take(): string {
    const text = this.pieces.join("");
    this.pieces = [];
    this.endsInNewline = false;

    return text;
  }
}

function dispatchFrame(frame: string, handlers: StreamHandlers): void {
  let name = "message";
  const data: string[] = [];

  for (const line of frame.split("\n")) {
    if (line.startsWith("event:")) {
      name = line.slice("event:".length).trim();
    } else if (line.startsWith("data:")) {
      data.push(line.slice("data:".length).replace(/^ /, ""));
    }
  }

  if (data.length > 0 && Object.hasOwn(handlers, name)) {
    const handler = (handlers as Record<string, (data: unknown) => void>)[name]!;
    handler(JSON.parse(data.join("\n")));
  }
}

export interface StreamKeeperHooks {
  // The server accepted a stream, before its snapshot arrives.
  opened?: () => void;
  // The stream ended, failed or was dropped; the board stays as last known until a reopened stream resyncs it.
  disconnected?: () => void;
  // The server refused the session ([CHAM-6]); nothing is reopened.
  refused?: () => void;
  fetch?: Fetch;
  // Waits `ms` before a reconnect, or less once `signal` aborts.
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export interface StreamKeeper {
  // Settles once the session is refused or the keeper is closed.
  done: Promise<void>;
  // Drops the stream so that it is reopened from a fresh snapshot; nothing once the session is refused or the keeper
  // is closed.
  drop(): void;
  // Aborts the stream and any pending reconnect for good, telling no hook.
  close(): void;
}

// Waits `ms`, or less once `signal` aborts, leaving nothing on the signal once it resumes.
export function sleepFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resume) => {
    const aborted = () => {
      clearTimeout(timeout);
      resume();
    };
    const timeout = setTimeout(() => {
      signal.removeEventListener("abort", aborted);
      resume();
    }, ms);

    signal.addEventListener("abort", aborted, { once: true });
  });
}

// Keeps the event stream open: a stream that ends or fails is reopened with a fresh handshake ([SYNC-6],
// [SYNC-9b]), after a delay that grows with each attempt that never opened. A refused session or `close()` stops it.
// A request the server never answered means the connection is lost even if the event stream looks open: `drop()`
// abandons the stream so it is reopened.
export function keepEventStream(url: string, handlers: StreamHandlers, { opened = () => {}, disconnected = () => {}, refused = () => {}, fetch = globalFetch, sleep = sleepFor }: StreamKeeperHooks = {}): StreamKeeper {
  let streamAbort: AbortController | null = new AbortController();
  const closing = new AbortController();

  function drop(): void {
    if (streamAbort === null || closing.signal.aborted) {
      return;
    }

    disconnected();
    streamAbort.abort();
  }

  function close(): void {
    closing.abort();
    streamAbort?.abort();
  }

  async function run(): Promise<void> {
    for (let attempt = 0; !closing.signal.aborted; attempt += 1) {
      let wasOpened = false;

      streamAbort = new AbortController();

      try {
        await readEventStream(url, handlers, {
          opened: () => {
            wasOpened = true;
            opened();
          },
          signal: streamAbort.signal,
          fetch,
        });
      } catch (error) {
        if (!closing.signal.aborted && (error as { status?: number } | null)?.status === UNAUTHORIZED) {
          streamAbort = null;
          refused();
          return;
        }
      }

      if (closing.signal.aborted) {
        return;
      }

      if (wasOpened) {
        attempt = 0;
      }

      disconnected();
      await sleep(RECONNECT_DELAYS_MS[Math.min(attempt, RECONNECT_DELAYS_MS.length - 1)]!, closing.signal);
    }
  }

  return { done: run(), drop, close };
}

// How an op this seat sent stopped pending; see `createOutbox`.
export interface Outcome {
  refusal: string | null;
  unsent: boolean;
  ignored?: boolean;
  seq?: number | null;
}

export interface Outbox {
  submit(op: OpDraft): string;
  acknowledge(opId: string): void;
  resync(seq: number): void;
  outboxOps(): SubmittedOp[];
  // Sends the op waiting to be resent now, without waiting out the rest of its delay.
  resendNow(): void;
  // Sends nothing more: an op already posted is left to finish, and a queued or later one is never posted.
  close(): void;
}

export interface OutboxOptions {
  fetch?: Fetch;
  // Told each time the server leaves a post unanswered, with how many posts in a row it left unanswered.
  unanswered?: (inRow: number) => void;
  // The monotonic clock an op's `age_ms` is measured on ([OPS-8c]).
  now?: () => number;
  // Waits `ms` before a resend, or less once `signal` aborts.
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  // How long a post may go without a response before it counts as unanswered.
  timeoutMs?: number;
}

export const RESEND_DELAYS_MS: readonly number[] = [250, 500, 1000, 2000, 4000];

export const POST_TIMEOUT_MS = 10_000;

// A gateway between this seat and the server answered for it, so the op may never have reached the server.
const GATEWAY_STATUSES: readonly number[] = [502, 503, 504];

interface OutboxEntry {
  op: SubmittedOp;
  sent: boolean;
  seq: number | null;
}

interface Reply {
  seq: number | null;
  refusal: string | null;
  unanswered: boolean;
}

// The patch a later unposted update carries when it absorbs an earlier one ([SYNC-16c]): every field survives, the
// later value wins per field, `props` replaces the whole of `props`, and `parent`, `x` and `y` move together instead
// of being mixed across the two patches.
function mergedPatch(earlier: ObjectPatch, later: ObjectPatch): ObjectPatch {
  const merged: Record<string, unknown> = { ...earlier, ...later };
  const group = ["parent", "x", "y"] as const;

  if (group.some((field) => later[field] !== undefined)) {
    for (const field of group) {
      delete merged[field];
    }
    for (const field of group) {
      if (later[field] !== undefined) {
        merged[field] = later[field];
      }
    }
  }

  return merged as ObjectPatch;
}

// Ops are posted one at a time in the order issued ([SYNC-10]) and stay pending until their echo, a snapshot that
// already holds them, or a refusal. `onSettled(op, outcome)` is told once per op when it stops pending:
// `outcome.refusal` is the server's error code, or null when the op was not refused, `outcome.unsent` is true when
// the queue closed before the server answered it, and `outcome.ignored` is true when the server answered
// `{seq: null}` because the op had no effect. `outcome.seq` is the seq the server answered the op with, which it
// applied as, or null when it answered none; an op the resync snapshot settled has one, though its echo never came. An
// op a later unposted op absorbed or cancelled settles at once, without being posted ([SYNC-16c], [SYNC-16d]).
//
// Only an unposted op may be discarded: the in-flight op and one already answered but awaiting its echo stay as
// they are ([SYNC-16b]). A discarded op is never retried, dated or revived by a resync ([SYNC-16e]). An op the
// server never answered is sent again with the same `op_id` and its `age_ms`, after a delay that grows with each
// resend, and the ops behind it wait ([SYNC-13], [SYNC-13c]); the server applies it once ([OPS-8]).
export function createOutbox(
  opsUrl: string,
  onSettled: (op: SubmittedOp, outcome: Required<Outcome>) => void = () => {},
  { fetch = globalFetch, unanswered = () => {}, now = () => performance.now(), sleep = sleepFor, timeoutMs = POST_TIMEOUT_MS }: OutboxOptions = {},
): Outbox {
  const entries: OutboxEntry[] = [];
  let sending = false;
  let snapshotSeq = 0;
  let closed = false;
  let unansweredInRow = 0;
  let inFlight: OutboxEntry | null = null;
  let resendDelay: AbortController | null = null;

  function submit(op: OpDraft): string {
    const entry: OutboxEntry = { op: { op_id: newId(), ...op }, sent: false, seq: null };
    if (closed) {
      return entry.op.op_id;
    }

    if (absorb(entry)) {
      discardNew(entry.op);
      return entry.op.op_id;
    }

    entries.push(entry);
    void sendNext();

    return entry.op.op_id;
  }

  async function sendNext(): Promise<void> {
    const entry = entries.find((candidate) => !candidate.sent);
    if (closed || sending || !entry) {
      return;
    }

    sending = true;
    entry.sent = true;
    inFlight = entry;

    const reply = await sendUntilAnswered(entry);
    sending = false;
    inFlight = null;
    entry.seq = reply.seq;

    if (reply.unanswered) {
      discard(entry, { unsent: true });
    } else if (reply.refusal !== null) {
      discard(entry, { refusal: reply.refusal });
    } else if (entry.seq === null) {
      discard(entry, { ignored: true });
    } else if (entry.seq <= snapshotSeq) {
      discard(entry);
    }

    void sendNext();
  }

  // Resends `entry` until the server answers, the op settles some other way, or the queue closes.
  async function sendUntilAnswered(entry: OutboxEntry): Promise<Reply> {
    const firstSentAt = now();
    let reply = await post(opsUrl, entry.op, fetch, timeoutMs);

    for (let resends = 0; reply.unanswered; resends += 1) {
      if (closed || !entries.includes(entry)) {
        return reply;
      }

      unansweredInRow += 1;
      unanswered(unansweredInRow);

      await waitToResend(RESEND_DELAYS_MS[Math.min(resends, RESEND_DELAYS_MS.length - 1)]!);
      if (closed || !entries.includes(entry)) {
        return reply;
      }

      reply = await post(opsUrl, { ...entry.op, age_ms: Math.max(0, Math.round(now() - firstSentAt)) }, fetch, timeoutMs);
    }

    unansweredInRow = 0;
    return reply;
  }

  async function waitToResend(ms: number): Promise<void> {
    resendDelay = new AbortController();
    await sleep(ms, resendDelay.signal);
    resendDelay = null;
  }

  function discard(entry: OutboxEntry, { refusal = null, unsent = false, ignored = false }: Partial<Outcome> = {}): void {
    const index = entries.indexOf(entry);
    if (index < 0) {
      return;
    }

    entries.splice(index, 1);
    if (entry === inFlight) {
      resendNow();
    }

    onSettled(entry.op, { refusal, unsent, ignored, seq: entry.seq });
  }

  // Settles a coalesced op at the end of the submitting task, once the caller has registered its own op id. It is
  // removed from the outbox at once, so it is never posted, resent, dated or brought back by a resync.
  function discardUnposted(op: SubmittedOp): void {
    const entry = entries.find((candidate) => candidate.op.op_id === op.op_id);
    if (entry) {
      entries.splice(entries.indexOf(entry), 1);
    }

    queueMicrotask(() => onSettled(op, { refusal: null, unsent: false, ignored: false, seq: null }));
  }

  // Cancelling a container add cancels its descendants' adds too ([SYNC-16d]).
  function discardChildren(containerId: string): void {
    const containers = [containerId];

    while (containers.length > 0) {
      const parent = containers.shift()!;

      for (const candidate of [...entries]) {
        if (candidate.sent || candidate.op.type !== "add" || candidate.op.object.parent !== parent) {
          continue;
        }

        discardUnposted(candidate.op);
        if (isFilledContainer(candidate.op.object.kind)) {
          containers.push(candidate.op.object.id);
        }
      }
    }
  }

  function discardAdd(add: Extract<SubmittedOp, { type: "add" }>): void {
    discardUnposted(add);
    if (isFilledContainer(add.object.kind) || add.object.kind === "frame") {
      discardChildren(add.object.id);
    }
  }

  function discardNew(op: SubmittedOp): void {
    if (op.type === "add") {
      discardAdd(op);
    } else {
      discardUnposted(op);
    }
  }

  // Absorbs or cancels the new op against the unposted ops before it ([SYNC-16c], [SYNC-16d]); the in-flight op,
  // `meta`, `batch` and `revert` ops take no part ([SYNC-16g]). Returns true when the new op itself is discarded.
  function absorb(entry: OutboxEntry): boolean {
    const op = entry.op;

    if (op.type === "update") {
      let earlier: OutboxEntry | null = null;

      for (const candidate of entries) {
        if (!candidate.sent && candidate.op.type === "update" && candidate.op.id === op.id) {
          earlier = candidate;
        }
      }

      if (earlier?.op.type === "update") {
        entry.op = { ...op, patch: mergedPatch(earlier.op.patch, op.patch) };
        discardUnposted(earlier.op);
      }

      return false;
    }

    if (op.type === "add") {
      let cancelled = false;

      for (const candidate of [...entries]) {
        if (!candidate.sent && candidate.op.type === "delete" && candidate.op.id === op.object.id) {
          discardUnposted(candidate.op);
          cancelled = true;
        }
      }

      return cancelled;
    }

    if (op.type === "delete") {
      let cancelled = false;

      for (const candidate of [...entries]) {
        if (!candidate.sent && candidate.op.type === "add" && candidate.op.object.id === op.id) {
          discardAdd(candidate.op);
          cancelled = true;
        }
      }

      return cancelled;
    }

    return false;
  }

  // The echo of the op being resent shows its post got through, which ends the run of unanswered posts.
  function acknowledge(opId: string): void {
    const entry = entries.find((candidate) => candidate.op.op_id === opId);
    if (!entry) {
      return;
    }

    if (entry === inFlight) {
      unansweredInRow = 0;
    }

    discard(entry);
  }

  function resync(seq: number): void {
    snapshotSeq = seq;
    for (const entry of entries.filter((candidate) => candidate.seq !== null && candidate.seq <= seq)) {
      discard(entry);
    }
  }

  function resendNow(): void {
    resendDelay?.abort();
  }

  function close(): void {
    closed = true;
    resendNow();
  }

  return { submit, acknowledge, resync, resendNow, close, outboxOps: () => entries.map((entry) => entry.op) };
}

// The server answered unless the request failed, went without a response for `timeoutMs`, or met a gateway that
// answered for the server without an error code ([SYNC-13b]).
async function post(opsUrl: string, op: SubmittedOp & { age_ms?: number }, fetch: Fetch, timeoutMs: number): Promise<Reply> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), timeoutMs);

  try {
    const response = await fetch(opsUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(op),
      signal: timeout.signal,
    });

    const reply = await errorReply(response);
    if (timeout.signal.aborted || (GATEWAY_STATUSES.includes(response.status) && reply.error === undefined)) {
      return { seq: null, refusal: null, unanswered: true };
    }

    if (!response.ok) {
      return { seq: null, refusal: String(reply.error ?? response.status), unanswered: false };
    }

    return { seq: (reply.seq as number | undefined) ?? null, refusal: null, unanswered: false };
  } catch {
    return { seq: null, refusal: null, unanswered: true };
  } finally {
    clearTimeout(timer);
  }
}

async function errorReply(response: Response): Promise<Record<string, unknown>> {
  return response.json().catch(() => ({}));
}

// Asks the server for a new display name ([CHAM-4g]). Resolves to null once taken, or to the refusal's error code,
// `unreachable` when the server never answered.
export async function postName(url: string, name: string, fetch: Fetch = globalFetch): Promise<string | null> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });

    if (response.ok) {
      return null;
    }

    const reply = await errorReply(response);
    return String(reply.error ?? response.status);
  } catch {
    return "unreachable";
  }
}

// Sends one signal ([API-11]): null once accepted, or the refusal's code, `unreachable` when it never got an answer.
export async function postSignal(url: string, signal: MemberSignal, fetch: Fetch = globalFetch): Promise<string | null> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(signal),
    });

    if (response.ok) {
      return null;
    }

    const reply = await errorReply(response);
    return String(reply.error ?? response.status);
  } catch {
    return "unreachable";
  }
}

export type Upload = { uploaded: UploadedImage } | { refusal: string } | { unreachable: true };

// What a seat calls an upload the server never answered, which is not retried ([SYNC-14d]).
export const UPLOAD_UNANSWERED = "upload_unanswered";

// Uploads an image's bytes ([API-1]): what the server stored, its refusal's error code, or `unreachable` when it
// never answered or `signal` aborted it.
export async function uploadImage(url: string, file: Blob, fetch: Fetch = globalFetch, signal?: AbortSignal): Promise<Upload> {
  try {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": file.type }, body: file, signal });
    if (response.ok) {
      return { uploaded: (await response.json()) as UploadedImage };
    }

    const reply = await errorReply(response);
    return { refusal: String(reply.error ?? response.status) };
  } catch {
    return { unreachable: true };
  }
}
