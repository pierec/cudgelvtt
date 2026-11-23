import { afterEach, describe, expect, it, vi } from "vitest";

import type { Outcome } from "../src/domain/history";
import { RECONNECT_DELAYS_MS, StreamRefused, createOpQueue, keepEventStream, newId, postName, readEventStream, sleepFor, uploadImage } from "../src/domain/sync";
import type { Fetch } from "../src/domain/sync";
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
    const ops = createOpQueue("/c/x/ops", (op, outcome) => settled.push([op, outcome]), fetch);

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
    expect(ops.pendingOps().map((op) => op.op_id)).toEqual([first, second]);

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
    expect(settled).toEqual([[expect.objectContaining({ op_id: first }), { refusal: "object_quota_exceeded", unsent: false, ignored: false }]]);
  });

  it("keeps an applied op pending until its echo", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, settled } = queue(fetch);

    const opId = ops.submit({ type: "delete", id: "a" });
    calls[0]!.reply(json({ seq: 3 }));
    await settle();

    expect(settled).toEqual([]);

    ops.acknowledge(opId);
    expect(settled).toEqual([[expect.objectContaining({ op_id: opId }), { refusal: null, unsent: false, ignored: false }]]);
    expect(ops.pendingOps()).toEqual([]);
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

    expect(settled.map(([, outcome]) => outcome)).toEqual([{ refusal: "invalid_size", unsent: false, ignored: false }]);
    expect(calls).toHaveLength(2);
  });

  it("uses the status as the refusal when the body has no error code", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, settled } = queue(fetch);

    ops.submit({ type: "delete", id: "a" });
    calls[0]!.reply(new Response("oops", { status: 503 }));
    await settle();

    expect(settled[0]![1].refusal).toBe("503");
  });

  it("settles an op the server never answered as unsent, without retrying it", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, settled } = queue(fetch);

    ops.submit({ type: "delete", id: "a" });
    calls[0]!.fail(new TypeError("offline"));
    await settle();

    expect(settled.map(([, outcome]) => outcome)).toEqual([{ refusal: null, unsent: true, ignored: false }]);
    expect(calls).toHaveLength(1);
  });

  it("settles an op that had no effect as ignored", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, settled } = queue(fetch);

    ops.submit({ type: "delete", id: "gone" });
    calls[0]!.reply(json({ seq: null }));
    await settle();

    expect(settled.map(([, outcome]) => outcome)).toEqual([{ refusal: null, unsent: false, ignored: true }]);
  });

  it("settles ops a resync snapshot already holds, now or when their reply arrives", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, settled } = queue(fetch);

    const first = ops.submit({ type: "delete", id: "a" });
    const second = ops.submit({ type: "delete", id: "b" });
    calls[0]!.reply(json({ seq: 4 }));
    await settle();

    ops.resync(5);
    expect(settled.map(([op]) => op.op_id)).toEqual([first]);

    calls[1]!.reply(json({ seq: 5 }));
    await settle();
    expect(settled.map(([op]) => op.op_id)).toEqual([first, second]);
  });

  it("keeps an op the snapshot does not hold pending", async () => {
    const { fetch, calls } = controlledFetch();
    const { ops, settled } = queue(fetch);

    ops.submit({ type: "delete", id: "a" });
    ops.resync(5);
    calls[0]!.reply(json({ seq: 6 }));
    await settle();

    expect(settled).toEqual([]);
    expect(ops.pendingOps()).toHaveLength(1);
  });

  it("posts through the global fetch as it stands when the op is sent", async () => {
    const wrapper = vi.fn(async () => json({ seq: 1 }));
    const ops = createOpQueue("/ops");
    vi.stubGlobal("fetch", wrapper);

    ops.submit({ type: "clear" });

    expect(wrapper).toHaveBeenCalledOnce();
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
