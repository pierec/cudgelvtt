// A fake server for the chamber's tests: a fetch that feeds the event stream and answers posted ops and names.

import type { Fetch } from "../src/domain/sync";
import type { OpEvent, Presence, Snapshot, SubmittedOp } from "../src/domain/wire";

export type Reply = { status: number; body: Record<string, unknown> };

export interface FakeServer {
  fetch: Fetch;
  posted: SubmittedOp[];
  send(name: "snapshot", data: Snapshot): void;
  send(name: "op", data: OpEvent): void;
  send(name: "presence", data: Presence): void;
  // Answers the next posted ops in turn; an op past these is accepted at the next sequence number.
  answerOps(...replies: Reply[]): void;
  answerName(reply: Reply): void;
  // The event stream is refused, as for a session the server no longer accepts.
  refuseStream(): void;
}

const json = ({ status, body }: Reply): Response => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export function fakeServer(): FakeServer {
  const encoder = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (opened) => void (controller = opened) });
  const posted: SubmittedOp[] = [];
  const opReplies: Reply[] = [];
  let nameReply: Reply = { status: 200, body: {} };
  let streamRefused = false;

  const fetch: Fetch = (input, init) => {
    if (input.endsWith("/events")) {
      return Promise.resolve(streamRefused ? json({ status: 401, body: { error: "invalid_session" } }) : new Response(body));
    }

    if (input.endsWith("/name")) {
      return Promise.resolve(json(nameReply));
    }

    posted.push(JSON.parse(String(init?.body)) as SubmittedOp);

    return Promise.resolve(json(opReplies.shift() ?? { status: 200, body: { seq: posted.length + 1 } }));
  };

  return {
    fetch,
    posted,
    send: (name: string, data: unknown) => controller.enqueue(encoder.encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`)),
    answerOps: (...replies) => void opReplies.push(...replies),
    answerName: (reply) => void (nameReply = reply),
    refuseStream: () => void (streamRefused = true),
  };
}
