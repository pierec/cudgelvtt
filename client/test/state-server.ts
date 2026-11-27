// A fake server for the chamber's tests: a fetch that feeds the event stream and answers posted ops and names.

import type { Fetch } from "../src/domain/sync";
import type { BeckonEvent, BeckonTarget, MemberSignal, OpEvent, Presence, Snapshot, SubmittedOp } from "../src/domain/wire";

export type Reply = { status: number; body: Record<string, unknown> };

export type ServerEvent = ["snapshot", Snapshot] | ["op", OpEvent] | ["presence", Presence] | ["beckon", BeckonEvent];

export interface FakeServer {
  fetch: Fetch;
  posted: SubmittedOp[];
  signals: MemberSignal[];
  beckoned: BeckonTarget[];
  // How many times the event stream was asked for, and whether one is open now.
  streams(): number;
  streamOpen(): boolean;
  // The server ends the open event stream.
  end(): void;
  send(name: "snapshot", data: Snapshot): void;
  send(name: "op", data: OpEvent): void;
  send(name: "presence", data: Presence): void;
  send(name: "beckon", data: BeckonEvent): void;
  // Sends events in one chunk, as one read of the stream receives them.
  sendTogether(...events: ServerEvent[]): void;
  // Answers the next posted ops in turn; an op past these is accepted at the next sequence number.
  answerOps(...replies: Reply[]): void;
  answerName(reply: Reply): void;
  // Answers every beckon from now on with `reply`, or fails to answer it at all.
  answerBeckons(reply: Reply | "unreachable"): void;
  // The event stream is refused, as for a session the server no longer accepts.
  refuseStream(): void;
}

const frame = (name: string, data: unknown): string => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;

const json = ({ status, body }: Reply): Response => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export function fakeServer(): FakeServer {
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  let streams = 0;
  const posted: SubmittedOp[] = [];
  const signals: MemberSignal[] = [];
  const beckoned: BeckonTarget[] = [];
  let beckonReply: Reply | "unreachable" = { status: 200, body: {} };
  const opReplies: Reply[] = [];
  let nameReply: Reply = { status: 200, body: {} };
  let streamRefused = false;

  const fetch: Fetch = (input, init) => {
    if (input.endsWith("/events")) {
      streams += 1;

      return Promise.resolve(streamRefused ? json({ status: 401, body: { error: "invalid_session" } }) : new Response(eventStream(init?.signal)));
    }

    if (input.endsWith("/name")) {
      return Promise.resolve(json(nameReply));
    }

    if (input.endsWith("/signals")) {
      const signal = JSON.parse(String(init?.body)) as MemberSignal;
      signals.push(signal);
      beckoned.push(signal.target);

      return beckonReply === "unreachable" ? Promise.reject(new TypeError("Failed to fetch")) : Promise.resolve(json(beckonReply));
    }

    posted.push(JSON.parse(String(init?.body)) as SubmittedOp);

    return Promise.resolve(json(opReplies.shift() ?? { status: 200, body: { seq: posted.length + 1 } }));
  };

  // An aborted stream fails as a browser's does, and what the server sends after that reaches no one.
  function eventStream(signal: AbortSignal | null | undefined): ReadableStream<Uint8Array> {
    return new ReadableStream<Uint8Array>({
      start(opened) {
        controller = opened;

        signal?.addEventListener("abort", () => {
          controller = null;
          opened.error(new DOMException("aborted", "AbortError"));
        });
      },
    });
  }

  return {
    fetch,
    posted,
    signals,
    beckoned,
    streams: () => streams,
    streamOpen: () => controller !== null,
    end: () => {
      controller?.close();
      controller = null;
    },
    send: (name: string, data: unknown) => controller?.enqueue(encoder.encode(frame(name, data))),
    sendTogether: (...events) => controller?.enqueue(encoder.encode(events.map(([name, data]) => frame(name, data)).join(""))),
    answerOps: (...replies) => void opReplies.push(...replies),
    answerName: (reply) => void (nameReply = reply),
    answerBeckons: (reply) => void (beckonReply = reply),
    refuseStream: () => void (streamRefused = true),
  };
}
