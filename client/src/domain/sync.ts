// The wire: the event stream read through fetch, and the queue of ops awaiting their echo.
//
// Every request goes through a `Fetch`, by default the global `fetch` as it stands when the request is made, so a
// wrapper installed after this module loaded still sees every op, upload and event stream.

import type { OpDraft, OpEvent, Presence, Snapshot, SubmittedOp, UploadedImage } from "./wire";
import type { Outcome } from "./history";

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
  let buffered = "";

  for (;;) {
    const { value, done } = await reader.read();
    if (done) {
      return;
    }

    buffered += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");

    let end;
    while ((end = buffered.indexOf(FRAME_END)) >= 0) {
      dispatchFrame(buffered.slice(0, end), handlers);
      buffered = buffered.slice(end + FRAME_END.length);
    }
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

export interface OpQueue {
  submit(op: OpDraft): string;
  acknowledge(opId: string): void;
  resync(seq: number): void;
  pendingOps(): SubmittedOp[];
  // Sends nothing more: an op already posted is left to finish, and a queued or later one is never posted.
  close(): void;
}

interface QueueEntry {
  op: SubmittedOp;
  sent: boolean;
  seq: number | null;
}

interface Reply {
  seq: number | null;
  refusal: string | null;
  unsent: boolean;
}

// Ops are posted one at a time in the order issued ([SYNC-10]) and stay pending until their echo,
// a snapshot that already holds them, a refusal, or a failure to reach the server. `onSettled(op, outcome)` is
// told once per op when it stops pending: `outcome.refusal` is the server's error code, or null when the op was
// not refused, `outcome.unsent` is true when the server never answered, and `outcome.ignored` is true when the
// server answered `{seq: null}` because the op had no effect. An unsent op is not retried.
export function createOpQueue(opsUrl: string, onSettled: (op: SubmittedOp, outcome: Required<Outcome>) => void = () => {}, fetch: Fetch = globalFetch): OpQueue {
  const pending: QueueEntry[] = [];
  let sending = false;
  let snapshotSeq = 0;
  let closed = false;

  function submit(op: OpDraft): string {
    const entry: QueueEntry = { op: { op_id: newId(), ...op }, sent: false, seq: null };
    if (closed) {
      return entry.op.op_id;
    }

    pending.push(entry);
    void sendNext();

    return entry.op.op_id;
  }

  async function sendNext(): Promise<void> {
    const entry = pending.find((candidate) => !candidate.sent);
    if (closed || sending || !entry) {
      return;
    }

    sending = true;
    entry.sent = true;

    const reply = await post(opsUrl, entry.op, fetch);
    sending = false;
    entry.seq = reply.seq;

    if (reply.unsent) {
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

  function discard(entry: QueueEntry, { refusal = null, unsent = false, ignored = false }: Partial<Outcome> = {}): void {
    const index = pending.indexOf(entry);
    if (index < 0) {
      return;
    }

    pending.splice(index, 1);
    onSettled(entry.op, { refusal, unsent, ignored });
  }

  function acknowledge(opId: string): void {
    const entry = pending.find((candidate) => candidate.op.op_id === opId);
    if (entry) {
      discard(entry);
    }
  }

  function resync(seq: number): void {
    snapshotSeq = seq;
    for (const entry of pending.filter((candidate) => candidate.seq !== null && candidate.seq <= seq)) {
      discard(entry);
    }
  }

  function close(): void {
    closed = true;
  }

  return { submit, acknowledge, resync, close, pendingOps: () => pending.map((entry) => entry.op) };
}

async function post(opsUrl: string, op: SubmittedOp, fetch: Fetch): Promise<Reply> {
  try {
    const response = await fetch(opsUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(op),
    });

    const reply = await errorReply(response);
    if (!response.ok) {
      return { seq: null, refusal: String(reply.error ?? response.status), unsent: false };
    }

    return { seq: (reply.seq as number | undefined) ?? null, refusal: null, unsent: false };
  } catch {
    return { seq: null, refusal: null, unsent: true };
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

export type Upload = { uploaded: UploadedImage } | { refusal: string } | { unreachable: true };

// Uploads an image's bytes ([API-1]): what the server stored, its refusal's error code, or `unreachable` when it
// never answered.
export async function uploadImage(url: string, file: Blob, fetch: Fetch = globalFetch): Promise<Upload> {
  try {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": file.type }, body: file });
    if (response.ok) {
      return { uploaded: (await response.json()) as UploadedImage };
    }

    const reply = await errorReply(response);
    return { refusal: String(reply.error ?? response.status) };
  } catch {
    return { unreachable: true };
  }
}
