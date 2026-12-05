import { afterEach, describe, expect, it, vi } from "vitest";

import { note, room } from "./domain-fixtures";

import { POST_TIMEOUT_MS, RECONNECT_DELAYS_MS, RESEND_DELAYS_MS, StreamRefused, createOutbox, keepEventStream, newId, postName, readEventStream, sleepFor, uploadImage } from "../src/domain/sync";
import type { Fetch, Outcome } from "../src/domain/sync";
import type { SubmittedOp } from "../src/domain/wire";

const encoder = new TextEncoder();

// A response whose body yields `chunks` in turn, then ends unless `open`.
function streamResponse(chunks: string[], { status = 200, open = false } = {}): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }

      if (!open) {
        controller.close();
      }
    },
  });

  return new Response(body, { status });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

interface Call {
  url: string;
  init: RequestInit | undefined;
  reply: (response: Response) => void;
  fail: (error: unknown) => void;
}

// A fetch whose every call waits until the test answers it.
function controlledFetch(): { fetch: Fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: Fetch = (url, init) =>
    new Promise((reply, fail) => {
      calls.push({ url, init, reply, fail });
    });

  return { fetch, calls };
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("event stream", () => {
  it("dispatches each named event's JSON data, across chunk boundaries and CRLF", async () => {
    const seen: unknown[] = [];
    const fetch: Fetch = async () =>
      streamResponse([
        'event: snapshot\r\ndata: {"seq":',
        '0}\r\n\r\n:ka\n\nid: 1\nevent: op\ndata: {"seq":1}\n\n',
        "event: presence\ndata:",
        '{"status":"join"}\n\nevent: other\ndata: {}\n\n',
      ]);

    await readEventStream("/c/x/events", { snapshot: (body) => seen.push(["snapshot", body]), op: (body) => seen.push(["op", body]), presence: (body) => seen.push(["presence", body]) }, { fetch });

    expect(seen).toEqual([
      ["snapshot", { seq: 0 }],
      ["op", { seq: 1 }],
      ["presence", { status: "join" }],
    ]);
  });

  it("joins multi-line data with newlines and keeps a frame left unfinished undelivered", async () => {
    const seen: unknown[] = [];
    const fetch: Fetch = async () => streamResponse(['event: op\ndata: {"a":\ndata: 1}\n\n', 'event: op\ndata: {"a":2}\n']);

    await readEventStream("/e", { op: (body) => seen.push(body) }, { fetch });

    expect(seen).toEqual([{ a: 1 }]);
  });

  it("dispatches a frame read in many pieces, with its end split between two of them", async () => {
    const seen: unknown[] = [];
    const fetch: Fetch = async () => streamResponse(['event: op\ndata: {"text":"', ...Array(30).fill("xx"), '"}\n', '\nevent: op\ndata: {"text":"y"}\n', "", "\n"]);

    await readEventStream("/e", { op: (body) => seen.push(body) }, { fetch });

    expect(seen).toEqual([{ text: "x".repeat(60) }, { text: "y" }]);
  });

  it("asks for an event stream and is told it opened before any event", async () => {
    const order: string[] = [];
    let init: RequestInit | undefined;
    const fetch: Fetch = async (_url, given) => {
      init = given;
      return streamResponse(['event: snapshot\ndata: {"seq":0}\n\n']);
    };

    await readEventStream("/e", { snapshot: () => order.push("snapshot") }, { fetch, opened: () => order.push("opened") });

    expect(order).toEqual(["opened", "snapshot"]);
    expect(init?.headers).toEqual({ Accept: "text/event-stream" });
  });

  it("rejects a refused stream with its status", async () => {
    const fetch: Fetch = async () => json({ error: "invalid_session" }, 401);
    const opened = vi.fn();

    const error = await readEventStream("/e", {}, { fetch, opened }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(StreamRefused);
    expect((error as StreamRefused).status).toBe(401);
    expect(opened).not.toHaveBeenCalled();
  });

  it("goes through the global fetch as it stands when the stream opens", async () => {
    const wrapper = vi.fn(async () => streamResponse([]));
    vi.stubGlobal("fetch", wrapper);

    await readEventStream("/c/x/events", {});

    expect(wrapper).toHaveBeenCalledWith("/c/x/events", expect.objectContaining({ headers: { Accept: "text/event-stream" } }));
  });

  it("stops when its signal aborts", async () => {
    const abort = new AbortController();
    const fetch: Fetch = async (_url, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          init?.signal?.addEventListener("abort", () => controller.error(new Error("aborted")));
        },
      });
      return new Response(body);
    };

    const reading = readEventStream("/e", {}, { fetch, signal: abort.signal });
    abort.abort();

    await expect(reading).rejects.toThrow("aborted");
  });
});

describe("keeping the stream open", () => {
  it("reopens after growing delays, back to the first once a stream opened", async () => {
    const delays: number[] = [];
    let attempt = 0;
    const fetch: Fetch = async () => {
      attempt += 1;
      if (attempt === 7) {
        return json({ error: "invalid_session" }, 401);
      }

      return attempt === 6 ? streamResponse([]) : Promise.reject(new TypeError("offline"));
    };
    const disconnected = vi.fn();
    const refused = vi.fn();

    const keeper = keepEventStream("/e", {}, { fetch, disconnected, refused, sleep: async (ms) => void delays.push(ms) });
    await keeper.done;

    expect(delays).toEqual([250, 500, 1000, 2000, 4000, 250]);
    expect(disconnected).toHaveBeenCalledTimes(6);
    expect(refused).toHaveBeenCalledOnce();
    expect(RECONNECT_DELAYS_MS).toEqual([250, 500, 1000, 2000, 4000]);
  });

  it("drops a stream that looks open so it resyncs from a fresh snapshot", async () => {
    const snapshots: unknown[] = [];
    let attempt = 0;
    const fetch: Fetch = async (_url, init) => {
      attempt += 1;
      if (attempt > 2) {
        return json({}, 401);
      }

      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(`event: snapshot\ndata: {"seq":${attempt}}\n\n`));
          init?.signal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
        },
      });
      return new Response(body);
    };
    const disconnected = vi.fn();

    const keeper = keepEventStream("/e", { snapshot: (body) => snapshots.push(body) }, { fetch, disconnected, sleep: async () => {} });
    await settle();
    keeper.drop();
    await settle();
    keeper.drop();
    await keeper.done;

    expect(snapshots).toEqual([{ seq: 1 }, { seq: 2 }]);
    expect(disconnected).toHaveBeenCalledTimes(4);

    keeper.drop();
    expect(disconnected).toHaveBeenCalledTimes(4);
  });

  it("closes an open stream for good, telling no hook", async () => {
    let streams = 0;
    let aborted = false;
    const fetch: Fetch = async (_url, init) => {
      streams += 1;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          init?.signal?.addEventListener("abort", () => {
            aborted = true;
            controller.error(new DOMException("aborted", "AbortError"));
          });
        },
      });

      return new Response(body);
    };
    const opened = vi.fn();
    const disconnected = vi.fn();

    const keeper = keepEventStream("/e", {}, { fetch, opened, disconnected, sleep: async () => {} });
    await vi.waitFor(() => expect(opened).toHaveBeenCalledOnce());
    keeper.close();
    await keeper.done;
    keeper.drop();
    await settle();

    expect(aborted).toBe(true);
    expect(streams).toBe(1);
    expect(disconnected).not.toHaveBeenCalled();
  });

  it("closes during the wait before a reconnect, clearing its timer", async () => {
    vi.useFakeTimers();
    let streams = 0;
    const fetch: Fetch = () => {
      streams += 1;

      return Promise.reject(new TypeError("offline"));
    };
    const disconnected = vi.fn();

    const keeper = keepEventStream("/e", {}, { fetch, disconnected });
    await vi.waitFor(() => expect(disconnected).toHaveBeenCalledOnce());
    expect(vi.getTimerCount()).toBe(1);
    keeper.close();
    await keeper.done;

    expect(vi.getTimerCount()).toBe(0);
    expect(streams).toBe(1);
  });
});

describe("the wait before a reconnect", () => {
  it("leaves no listener on the signal once it runs out", async () => {
    vi.useFakeTimers();
    const closing = new AbortController();
    const added = vi.spyOn(closing.signal, "addEventListener");
    const removed = vi.spyOn(closing.signal, "removeEventListener");

    const waited = sleepFor(10, closing.signal);
    await vi.advanceTimersByTimeAsync(10);
    await waited;

    expect(removed).toHaveBeenCalledWith("abort", added.mock.calls[0]![1]);
  });

  it("ends early once its signal aborts, clearing its timer", async () => {
    vi.useFakeTimers();
    const closing = new AbortController();

    const waited = sleepFor(10_000, closing.signal);
    closing.abort();
    await waited;

    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("op queue", () => {
  function queue(fetch: Fetch) {
    const settled: [SubmittedOp, Required<Outcome>][] = [];
    const ops = createOutbox("/c/x/ops", (op, outcome) => settled.push([op, outcome]), { fetch });

    return { ops, settled };
  }

  it("gives each op a fresh op_id and posts it as JSON", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops } = queue(fetch);

    const opId = ops.submit({ type: "delete", id: "n" });

    expect(opId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("/c/x/ops");
    expect(calls[0]!.init).toMatchObject({ method: "POST", headers: { "Content-Type": "application/json" } });
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ op_id: opId, type: "delete", id: "n" });
  });

  it("posts one op at a time, in the order issued", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops } = queue(fetch);

    const first = ops.submit({ type: "delete", id: "a" });
    const second = ops.submit({ type: "delete", id: "b" });

    expect(calls).toHaveLength(1);
    expect(ops.outboxOps().map((op) => op.op_id)).toEqual([first, second]);

    calls[0]!.reply(json({ seq: 1 }));
    await settle();

    expect(calls).toHaveLength(2);
    expect(JSON.parse(String(calls[1]!.init?.body)).op_id).toBe(second);
  });

  it("posts no queued or later op once closed, letting the posted one finish", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, settled } = queue(fetch);

    const first = ops.submit({ type: "delete", id: "a" });
    ops.submit({ type: "delete", id: "b" });
    ops.close();
    ops.submit({ type: "delete", id: "c" });
    calls[0]!.reply(json({ error: "object_quota_exceeded" }, 409));
    await settle();

    expect(calls).toHaveLength(1);
    expect(settled).toEqual([[expect.objectContaining({ op_id: first }), { refusal: "object_quota_exceeded", unsent: false, ignored: false, seq: null }]]);
  });

  it("keeps an applied op pending until its echo", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, settled } = queue(fetch);

    const opId = ops.submit({ type: "delete", id: "a" });
    calls[0]!.reply(json({ seq: 3 }));
    await settle();

    expect(settled).toEqual([]);

    ops.acknowledge(opId);
    expect(settled).toEqual([[expect.objectContaining({ op_id: opId }), { refusal: null, unsent: false, ignored: false, seq: 3 }]]);
    expect(ops.outboxOps()).toEqual([]);
  });

  it("settles an op whose echo arrives before its reply once", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, settled } = queue(fetch);

    const opId = ops.submit({ type: "delete", id: "a" });
    ops.acknowledge(opId);
    calls[0]!.reply(json({ seq: 3 }));
    await settle();

    expect(settled).toHaveLength(1);
  });

  it("settles a refused op with the error code and sends the next", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, settled } = queue(fetch);

    ops.submit({ type: "delete", id: "a" });
    ops.submit({ type: "delete", id: "b" });
    calls[0]!.reply(json({ error: "invalid_size" }, 422));
    await settle();

    expect(settled.map(([, outcome]) => outcome)).toEqual([{ refusal: "invalid_size", unsent: false, ignored: false, seq: null }]);
    expect(calls).toHaveLength(2);
  });

  it("uses the status as the refusal when the body has no error code", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, settled } = queue(fetch);

    ops.submit({ type: "delete", id: "a" });
    calls[0]!.reply(new Response("oops", { status: 500 }));
    await settle();

    expect(settled[0]![1].refusal).toBe("500");
  });

  it("settles a gateway's answer that carries an error code as a refusal", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, settled } = queue(fetch);

    ops.submit({ type: "delete", id: "a" });
    calls[0]!.reply(json({ error: "busy" }, 503));
    await settle();

    expect(settled.map(([, outcome]) => outcome)).toEqual([{ refusal: "busy", unsent: false, ignored: false, seq: null }]);
  });

  it("settles an op that had no effect as ignored", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, settled } = queue(fetch);

    ops.submit({ type: "delete", id: "gone" });
    calls[0]!.reply(json({ seq: null }));
    await settle();

    expect(settled.map(([, outcome]) => outcome)).toEqual([{ refusal: null, unsent: false, ignored: true, seq: null }]);
  });

  it("settles ops a resync snapshot already holds, now or when their reply arrives", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, settled } = queue(fetch);

    const first = ops.submit({ type: "delete", id: "a" });
    const second = ops.submit({ type: "delete", id: "b" });
    calls[0]!.reply(json({ seq: 4 }));
    await settle();

    ops.resync(5);
    expect(settled.map(([op, outcome]) => [op.op_id, outcome.seq])).toEqual([[first, 4]]);

    calls[1]!.reply(json({ seq: 5 }));
    await settle();
    expect(settled.map(([op, outcome]) => [op.op_id, outcome.seq])).toEqual([
      [first, 4],
      [second, 5],
    ]);
  });

  it("keeps an op the snapshot does not hold pending", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, settled } = queue(fetch);

    ops.submit({ type: "delete", id: "a" });
    ops.resync(5);
    calls[0]!.reply(json({ seq: 6 }));
    await settle();

    expect(settled).toEqual([]);
    expect(ops.outboxOps()).toHaveLength(1);
  });

  it("posts through the global fetch as it stands when the op is sent", async () => {
    const wrapper = vi.fn(async () => json({ seq: 1 }));
    const ops = createOutbox("/ops");
    vi.stubGlobal("fetch", wrapper);

    ops.submit({ type: "delete", id: "a" });

    expect(wrapper).toHaveBeenCalledOnce();
  });
});

describe("op queue resends", () => {
  // A queue whose delays before a resend end only when the test ends them, on a clock the test moves.
  function resendingQueue(fetch: Fetch) {
    const settled: [SubmittedOp, Required<Outcome>][] = [];
    const delays: { ms: number; end: () => void }[] = [];
    const unanswered: number[] = [];
    let clock = 1000;
    const ops = createOutbox("/c/x/ops", (op, outcome) => settled.push([op, outcome]), {
      fetch,
      unanswered: (inRow) => void unanswered.push(inRow),
      now: () => clock,
      sleep: (ms, signal) =>
        new Promise((end) => {
          delays.push({ ms, end });
          signal.addEventListener("abort", () => end(), { once: true });
        }),
    });

    return { ops, settled, delays, unanswered, advance: (ms: number) => void (clock += ms) };
  }

  const bodyOf = (call: Call): Record<string, unknown> => JSON.parse(String(call.init?.body));

  const offline = (call: Call): void => call.fail(new TypeError("Failed to fetch"));

  it("waits 250, 500, 1000 and 2000 ms, then 4000 ms each time, and gives up on a post after 10 s", () => {
    expect(RESEND_DELAYS_MS).toEqual([250, 500, 1000, 2000, 4000]);
    expect(POST_TIMEOUT_MS).toBe(10_000);
  });

  it("resends an unanswered op with its op_id and age, after growing delays", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, settled, delays, advance } = resendingQueue(fetch);

    const opId = ops.submit({ type: "delete", id: "a" });
    expect(bodyOf(calls[0]!)).toEqual({ op_id: opId, type: "delete", id: "a" });

    for (let resend = 1; resend <= 6; resend += 1) {
      offline(calls[resend - 1]!);
      await settle();
      advance(300);
      delays[resend - 1]!.end();
      await settle();
    }

    expect(settled).toEqual([]);
    expect(delays.map((delay) => delay.ms)).toEqual([250, 500, 1000, 2000, 4000, 4000]);
    expect(calls.slice(1).map(bodyOf)).toEqual([300, 600, 900, 1200, 1500, 1800].map((age_ms) => ({ op_id: opId, type: "delete", id: "a", age_ms })));
  });

  it("keeps the ops behind a resent op waiting, then sends them in order", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, delays } = resendingQueue(fetch);

    const first = ops.submit({ type: "delete", id: "a" });
    const second = ops.submit({ type: "delete", id: "b" });
    offline(calls[0]!);
    await settle();
    delays[0]!.end();
    await settle();

    expect(calls.map((call) => bodyOf(call).op_id)).toEqual([first, first]);

    calls[1]!.reply(json({ seq: 7 }));
    await settle();

    expect(calls.map((call) => bodyOf(call).op_id)).toEqual([first, first, second]);
    expect(bodyOf(calls[2]!)).not.toHaveProperty("age_ms");
  });

  it.each([502, 503, 504])("resends an op a gateway answered with %i and no error code", async (status) => {
    const { fetch, calls } = controlledFetch();
    const { ops, settled, delays } = resendingQueue(fetch);

    ops.submit({ type: "delete", id: "a" });
    calls[0]!.reply(new Response("", { status }));
    await settle();

    expect(settled).toEqual([]);
    expect(delays).toHaveLength(1);
  });

  it("settles a resent op the server refuses, then sends the next", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, settled, delays } = resendingQueue(fetch);

    ops.submit({ type: "delete", id: "a" });
    ops.submit({ type: "delete", id: "b" });
    offline(calls[0]!);
    await settle();
    delays[0]!.end();
    await settle();
    calls[1]!.reply(json({ error: "stale_op" }, 409));
    await settle();

    expect(settled.map(([, outcome]) => outcome)).toEqual([{ refusal: "stale_op", unsent: false, ignored: false, seq: null }]);
    expect(calls).toHaveLength(3);
  });

  it("settles a resent op whose answer is at or below the resync snapshot's seq", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, settled, delays } = resendingQueue(fetch);

    const opId = ops.submit({ type: "delete", id: "a" });
    offline(calls[0]!);
    await settle();
    ops.resync(9);
    expect(settled).toEqual([]);

    delays[0]!.end();
    await settle();
    calls[1]!.reply(json({ seq: 9 }));
    await settle();

    expect(settled.map(([op, outcome]) => [op.op_id, outcome.seq])).toEqual([[opId, 9]]);
  });

  it("stops resending an op once its echo arrives, and sends the next at once", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, settled } = resendingQueue(fetch);

    const first = ops.submit({ type: "delete", id: "a" });
    const second = ops.submit({ type: "delete", id: "b" });
    offline(calls[0]!);
    await settle();
    ops.acknowledge(first);
    await settle();

    expect(settled.map(([op]) => op.op_id)).toEqual([first]);
    expect(calls.map((call) => bodyOf(call).op_id)).toEqual([first, second]);
  });

  it("resends at once when told to", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops } = resendingQueue(fetch);

    ops.submit({ type: "delete", id: "a" });
    offline(calls[0]!);
    await settle();
    ops.resendNow();
    await settle();

    expect(calls).toHaveLength(2);
  });

  it("counts the unanswered posts in a row, across ops, until one is answered", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, delays, unanswered } = resendingQueue(fetch);

    ops.submit({ type: "delete", id: "a" });
    offline(calls[0]!);
    await settle();
    delays[0]!.end();
    await settle();
    calls[1]!.reply(json({ seq: 3 }));
    await settle();
    ops.submit({ type: "delete", id: "b" });
    offline(calls[2]!);
    await settle();

    expect(unanswered).toEqual([1, 1]);
  });

  it("ends the run of unanswered posts when an op settles by its echo", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, delays, unanswered } = resendingQueue(fetch);

    const first = ops.submit({ type: "delete", id: "a" });
    ops.submit({ type: "delete", id: "b" });
    offline(calls[0]!);
    await settle();
    delays[0]!.end();
    await settle();
    offline(calls[1]!);
    await settle();
    ops.acknowledge(first);
    await settle();
    offline(calls[2]!);
    await settle();

    expect(unanswered).toEqual([1, 2, 1]);
  });

  it("keeps the run of unanswered posts going when a resync or an echo settles an older op", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, delays, unanswered } = resendingQueue(fetch);

    const older = ops.submit({ type: "delete", id: "a" });
    const other = ops.submit({ type: "delete", id: "b" });
    ops.submit({ type: "delete", id: "c" });
    calls[0]!.reply(json({ seq: 5 }));
    await settle();
    calls[1]!.reply(json({ seq: 6 }));
    await settle();
    offline(calls[2]!);
    await settle();
    delays[0]!.end();
    await settle();
    offline(calls[3]!);
    await settle();

    ops.resync(5);
    ops.acknowledge(other);
    delays[1]!.end();
    await settle();
    offline(calls[4]!);
    await settle();

    expect(ops.outboxOps().map((op) => op.op_id)).not.toContain(older);
    expect(ops.outboxOps().map((op) => op.op_id)).not.toContain(other);
    expect(unanswered).toEqual([1, 2, 3]);
  });

  it("counts unanswered posts of several ops in a row when none settles between them", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, delays, unanswered } = resendingQueue(fetch);

    ops.submit({ type: "delete", id: "a" });
    ops.submit({ type: "delete", id: "b" });
    offline(calls[0]!);
    await settle();
    delays[0]!.end();
    await settle();
    calls[1]!.reply(json({ error: "invalid_size" }, 422));
    await settle();
    ops.submit({ type: "delete", id: "c" });
    offline(calls[2]!);
    await settle();
    delays[1]!.end();
    await settle();
    offline(calls[3]!);
    await settle();

    expect(unanswered).toEqual([1, 1, 2]);
  });

  it("neither counts nor waits on a post that fails after its op's echo arrived", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, delays, unanswered } = resendingQueue(fetch);

    const first = ops.submit({ type: "delete", id: "a" });
    const second = ops.submit({ type: "delete", id: "b" });
    ops.acknowledge(first);
    offline(calls[0]!);
    await settle();

    expect(unanswered).toEqual([]);
    expect(delays).toEqual([]);
    expect(calls.map((call) => bodyOf(call).op_id)).toEqual([first, second]);
  });

  it("neither counts nor waits on a post that fails after the queue closed", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, settled, delays, unanswered } = resendingQueue(fetch);

    ops.submit({ type: "delete", id: "a" });
    ops.close();
    offline(calls[0]!);
    await settle();

    expect(unanswered).toEqual([]);
    expect(delays).toEqual([]);
    expect(settled.map(([, outcome]) => outcome)).toEqual([{ refusal: null, unsent: true, ignored: false, seq: null }]);
  });

  it("settles an op waiting to be resent as unsent once closed", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, settled } = resendingQueue(fetch);

    ops.submit({ type: "delete", id: "a" });
    offline(calls[0]!);
    await settle();
    ops.close();
    await settle();

    expect(settled.map(([, outcome]) => outcome)).toEqual([{ refusal: null, unsent: true, ignored: false, seq: null }]);
    expect(calls).toHaveLength(1);
  });

  it("gives up on a post that goes without a response for the timeout, and resends it", async () => {
    vi.useFakeTimers();
    const fetch: Fetch = (_url, init) =>
      new Promise((_reply, fail) => {
        init?.signal?.addEventListener("abort", () => fail(new DOMException("timed out", "AbortError")));
      });
    const unanswered: number[] = [];
    const ops = createOutbox("/ops", () => {}, { fetch, unanswered: (inRow) => void unanswered.push(inRow), timeoutMs: 50, sleep: () => new Promise(() => {}) });

    ops.submit({ type: "delete", id: "a" });
    await vi.advanceTimersByTimeAsync(40);
    expect(unanswered).toEqual([]);

    await vi.advanceTimersByTimeAsync(20);
    expect(unanswered).toEqual([1]);
  });
});

describe("outbox coalescing", () => {
  function coalescingOutbox() {
    const { fetch, calls } = controlledFetch();
    const settled: [SubmittedOp, Required<Outcome>][] = [];
    const outbox = createOutbox("/c/x/ops", (op, outcome) => void settled.push([op, outcome]), { fetch });
    const bodyOf = (call: Call): Record<string, unknown> => JSON.parse(String(call.init?.body));

    return { outbox, calls, settled, bodyOf };
  }

  it("absorbs a later unposted update, keeping one patch with the later fields", async () => {
    const { outbox, calls, settled, bodyOf } = coalescingOutbox();

    outbox.submit({ type: "update", id: "blocker", kind: "note", patch: { x: 1 } });
    outbox.submit({ type: "update", id: "n", kind: "note", patch: { x: 10, y: 20, w: 30 } });
    outbox.submit({ type: "update", id: "n", kind: "note", patch: { x: 50, props: note("n", 0, 0).props } });
    await settle();

    expect(settled.map(([op]) => (op.type === "update" ? op.patch : null))).toEqual([{ x: 10, y: 20, w: 30 }]);
    expect(settled[0]![1]).toEqual({ refusal: null, unsent: false, ignored: false, seq: null });

    calls[0]!.reply(json({ seq: 1 }));
    await settle();

    expect(calls).toHaveLength(2);
    expect(bodyOf(calls[1]!)).toMatchObject({ id: "n", patch: { x: 50, w: 30, props: note("n", 0, 0).props } });
    expect(bodyOf(calls[1]!).patch).not.toHaveProperty("y");
  });

  it("moves parent, x and y together and replaces props wholesale", async () => {
    const { outbox, calls, bodyOf } = coalescingOutbox();
    const props = { ...note("n", 0, 0).props, text: "later" };

    outbox.submit({ type: "update", id: "blocker", kind: "note", patch: { x: 1 } });
    outbox.submit({ type: "update", id: "n", kind: "note", patch: { parent: "r", x: 10, y: 20, z: 3, props: note("n", 0, 0).props } });
    outbox.submit({ type: "update", id: "n", kind: "note", patch: { y: 90, props } });
    await settle();

    calls[0]!.reply(json({ seq: 1 }));
    await settle();

    expect(bodyOf(calls[1]!).patch).toEqual({ y: 90, z: 3, props });
  });

  it("leaves an in-flight update alone when a later update of the same object is unposted", async () => {
    const { outbox, calls, settled } = coalescingOutbox();

    outbox.submit({ type: "update", id: "n", kind: "note", patch: { x: 1 } });
    outbox.submit({ type: "update", id: "n", kind: "note", patch: { x: 2 } });
    await settle();

    expect(settled).toEqual([]);
    calls[0]!.reply(json({ seq: 1 }));
    await settle();

    expect(calls).toHaveLength(2);
  });

  it("cancels an unposted add and delete, with the adds parented to a cancelled room", async () => {
    const { outbox, calls, settled } = coalescingOutbox();

    outbox.submit({ type: "update", id: "blocker", kind: "note", patch: { x: 1 } });
    outbox.submit({ type: "add", object: room("r", 0, 0, 10, 10) });
    outbox.submit({ type: "add", object: note("child", 1, 1, { parent: "r" }) });
    outbox.submit({ type: "delete", id: "r" });
    await settle();

    expect(settled.map(([op]) => op.type)).toEqual(["add", "add", "delete"]);

    calls[0]!.reply(json({ seq: 1 }));
    await settle();

    expect(calls).toHaveLength(1);
  });

  it("cancels a room's grandchildren through a cancelled child room", async () => {
    const { outbox, calls, settled } = coalescingOutbox();

    outbox.submit({ type: "update", id: "blocker", kind: "note", patch: { x: 1 } });
    outbox.submit({ type: "add", object: room("r", 0, 0, 10, 10) });
    outbox.submit({ type: "add", object: room("s", 2, 2, 10, 10, { parent: "r" }) });
    outbox.submit({ type: "add", object: note("child", 3, 3, { parent: "s" }) });
    outbox.submit({ type: "delete", id: "r" });
    await settle();

    expect(settled.map(([, outcome]) => outcome)).toEqual(Array(4).fill({ refusal: null, unsent: false, ignored: false, seq: null }));

    calls[0]!.reply(json({ seq: 1 }));
    await settle();

    expect(calls).toHaveLength(1);
  });

  it("cancels an unposted add that follows a delete of the same id", async () => {
    const { outbox, calls, settled } = coalescingOutbox();

    outbox.submit({ type: "update", id: "blocker", kind: "note", patch: { x: 1 } });
    outbox.submit({ type: "delete", id: "n" });
    outbox.submit({ type: "add", object: note("n", 0, 0) });
    await settle();

    expect(settled.map(([op]) => op.type)).toEqual(["delete", "add"]);

    calls[0]!.reply(json({ seq: 1 }));
    await settle();

    expect(calls).toHaveLength(1);
  });

  it("never merges or discards meta, batch, revert or in-flight ops", async () => {
    const { outbox, calls, settled, bodyOf } = coalescingOutbox();

    outbox.submit({ type: "update", id: "n", kind: "note", patch: { x: 1 } });
    outbox.submit({ type: "meta", patch: { skull: true } });
    outbox.submit({ type: "meta", patch: { skull: false } });
    outbox.submit({ type: "delete", id: "solo" });
    outbox.submit({ type: "batch", ops: [{ type: "update", id: "n", kind: "note", patch: { x: 2 } }] });
    outbox.submit({ type: "revert", seq: 1 });
    outbox.submit({ type: "update", id: "n", kind: "note", patch: { x: 3 } });
    await settle();

    expect(settled).toEqual([]);

    for (const [index, call] of calls.entries()) {
      call.reply(json({ seq: index + 1 }));
      await settle();
    }

    expect(calls.map(bodyOf).map((body) => body.type)).toEqual(["update", "meta", "meta", "delete", "batch", "revert", "update"]);
  });

  it("does not revive a discarded op on a resync", async () => {
    const { outbox, calls, settled } = coalescingOutbox();

    outbox.submit({ type: "update", id: "blocker", kind: "note", patch: { x: 1 } });
    outbox.submit({ type: "add", object: note("n", 0, 0) });
    outbox.submit({ type: "delete", id: "n" });
    await settle();

    outbox.resync(99);
    calls[0]!.reply(json({ seq: 100 }));
    await settle();

    expect(calls).toHaveLength(1);
    expect(settled).toHaveLength(2);
  });
});

describe("names and uploads", () => {
  it("takes a name, or tells the refusal or that the server is unreachable", async () => {
    expect(await postName("/name", "Ada", async () => json({ client_id: "c", name: "Ada" }))).toBeNull();
    expect(await postName("/name", "Ada", async () => json({ error: "name_taken" }, 409))).toBe("name_taken");
    expect(await postName("/name", "Ada", async () => Promise.reject(new TypeError("offline")))).toBe("unreachable");
  });

  it("uploads an image's bytes with its type", async () => {
    let init: RequestInit | undefined;
    const fetch: Fetch = async (_url, given) => {
      init = given;
      return json({ file: "abc.png", natural_w: 10, natural_h: 20 }, 201);
    };
    const file = new Blob(["png"], { type: "image/png" });

    expect(await uploadImage("/img", file, fetch)).toEqual({ uploaded: { file: "abc.png", natural_w: 10, natural_h: 20 } });
    expect(init).toMatchObject({ method: "POST", headers: { "Content-Type": "image/png" }, body: file });
  });

  it("tells an upload's refusal or that the server is unreachable", async () => {
    const file = new Blob(["x"], { type: "text/plain" });

    expect(await uploadImage("/img", file, async () => json({ error: "unsupported_image" }, 415))).toEqual({ refusal: "unsupported_image" });
    expect(await uploadImage("/img", file, async () => Promise.reject(new TypeError("offline")))).toEqual({ unreachable: true });
  });
});

describe("ids", () => {
  it("makes distinct version 4 uuids", () => {
    expect(newId()).not.toBe(newId());
    expect(newId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
