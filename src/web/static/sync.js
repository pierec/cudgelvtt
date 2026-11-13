// The wire: the event stream read through fetch, and the queue of ops awaiting their echo.

const FRAME_END = "\n\n";

export function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// Resolves when the server ends the stream; rejects when it refuses, with the refusal's `status`, or when the
// connection fails or `signal` aborts it. `opened()` is told once the server accepts the stream, before any event arrives.
export async function readEventStream(url, handlers, opened = () => {}, signal = undefined) {
  const response = await fetch(url, { headers: { Accept: "text/event-stream" }, signal });
  if (!response.ok || !response.body) {
    throw Object.assign(new Error(`event stream refused: ${response.status}`), { status: response.status });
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

function dispatchFrame(frame, handlers) {
  let name = "message";
  const data = [];

  for (const line of frame.split("\n")) {
    if (line.startsWith("event:")) {
      name = line.slice("event:".length).trim();
    } else if (line.startsWith("data:")) {
      data.push(line.slice("data:".length).replace(/^ /, ""));
    }
  }

  if (data.length > 0 && Object.hasOwn(handlers, name)) {
    handlers[name](JSON.parse(data.join("\n")));
  }
}

// Ops are posted one at a time in the order issued ([SYNC-10]) and stay pending until their echo,
// a snapshot that already holds them, a refusal, or a failure to reach the server. `onSettled(op, outcome)` is
// told once per op when it stops pending: `outcome.refusal` is the server's error code, or null when the op was
// not refused, `outcome.unsent` is true when the server never answered, and `outcome.ignored` is true when the
// server answered `{seq: null}` because the op had no effect. An unsent op is not retried.
export function createOpQueue(opsUrl, onSettled = () => {}) {
  const pending = [];
  let sending = false;
  let snapshotSeq = 0;

  function submit(op) {
    const entry = { op: { op_id: newId(), ...op }, sent: false, seq: null };
    pending.push(entry);
    sendNext();

    return entry.op.op_id;
  }

  async function sendNext() {
    const entry = pending.find((candidate) => !candidate.sent);
    if (sending || !entry) {
      return;
    }

    sending = true;
    entry.sent = true;

    const reply = await post(opsUrl, entry.op);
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

    sendNext();
  }

  function discard(entry, { refusal = null, unsent = false, ignored = false } = {}) {
    const index = pending.indexOf(entry);
    if (index < 0) {
      return;
    }

    pending.splice(index, 1);
    onSettled(entry.op, { refusal, unsent, ignored });
  }

  function acknowledge(opId) {
    const entry = pending.find((candidate) => candidate.op.op_id === opId);
    if (entry) {
      discard(entry);
    }
  }

  function resync(seq) {
    snapshotSeq = seq;
    for (const entry of pending.filter((candidate) => candidate.seq !== null && candidate.seq <= seq)) {
      discard(entry);
    }
  }

  return { submit, acknowledge, resync, pendingOps: () => pending.map((entry) => entry.op) };
}

async function post(opsUrl, op) {
  try {
    const response = await fetch(opsUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(op),
    });

    const reply = await response.json().catch(() => ({}));
    if (!response.ok) {
      return { seq: null, refusal: String(reply.error ?? response.status), unsent: false };
    }

    return { seq: reply.seq ?? null, refusal: null, unsent: false };
  } catch {
    return { seq: null, refusal: null, unsent: true };
  }
}

// Asks the server for a new display name ([CHAM-4g]). Resolves to null once taken, or to the refusal's error code,
// `unreachable` when the server never answered.
export async function postName(url, name) {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });

    if (response.ok) {
      return null;
    }

    const reply = await response.json().catch(() => ({}));
    return String(reply.error ?? response.status);
  } catch {
    return "unreachable";
  }
}
