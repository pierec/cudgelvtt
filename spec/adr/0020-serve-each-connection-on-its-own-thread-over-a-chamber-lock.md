# 0020. Serve each connection on its own thread over a lock per chamber

- **Status:** Proposed
- **Date:** 2026-11-10

## Context

ADR 0002 runs the server on one event-loop thread, and the core has no locks: it is correct only because of that transport setting. The loop also supplies the core's timers, and every `web` handler takes odin-http types. One chamber's slow work delays every chamber: with a 17 MiB snapshot being joined in one chamber, events in another reached p99 719 ms and a worst of 960 ms. Keeping the loop unblocked has cost the watchdog and linger resets of ADR 0018, deferred buffer frees, six patches to odin-http (ADRs 0008, 0013), and a chamber load that cannot wait for a locked database (ADR 0015).

The threaded-transport spike in `spec/vtt-plan.md` built the alternative for `ops` and `events` and measured it. Its figures are recorded there.

## Decision

The unit of serialization is the chamber, and the core owns its own safety.

- Each loaded chamber has a mutex that guards all its state. `Chambers.mutex` guards the registry of loaded chambers and the chamber count. A thread holding the registry lock never waits for a chamber lock, so one busy chamber cannot keep the others from being found. Lock order: registry, chamber, the writer's mutex.
- An adapter reaches a chamber only through `core.hold_chamber`, which loads it if needed and returns it locked, and `core.release_chamber`. `submit_op` and `subscribe` run on a held chamber. The snapshot is rendered before the release, so no event can precede it ([SYNC-2]). `unsubscribe` takes the lock itself.
- A chamber counts its pins: holders, waiters and subscribers. Pins leave zero only under the registry lock, and the sweep unloads only an unpinned chamber it could lock.
- A miss puts a locked placeholder in the registry and reads storage outside the registry lock. Requests for that chamber wait for the load; a failed load leaves the registry and is freed by its last pin.
- `sweep_chambers` looks only into chambers it can lock without waiting. A held chamber is in use, stays, and counts with the size its last holder recorded. `core.sweep_start` runs the sweep on a thread the core owns.
- `Event_Sink.deliver` runs with the chamber held. It must only queue: it may neither block nor call the core.

The transport is a small blocking HTTP/1.1 server over `core:net`, one thread per connection, replacing odin-http.

- A request is parsed, handled and answered on its connection's thread. Bodies need `Content-Length`; a `Transfer-Encoding` header is answered 501 and the connection closes.
- A subscriber's thread drains a byte queue bounded at 1 MiB. It waits in `poll` on the socket and an `eventfd` the sink writes to, with the keepalive interval as the timeout, so it sees a disconnect at once.
- To send, the thread waits for the socket to be writable for at most `sse_write_timeout_seconds`, then sends what fits without blocking. The timeout therefore measures time without progress, as in ADR 0018, with no watchdog.
- A subscriber over the queue bound is marked doomed and its socket is shut down, which ends a send in progress. Stall drops still close with `SO_LINGER {1, 0}`.
- A chamber load may wait for a locked database: `Store.read_busy_timeout_ms` is set, which it must not be on a loop.

This supersedes ADR 0002, and ADR 0018's watchdog. The queue bound, the drop-and-resync model and the reset on a stall drop are unchanged.

## Alternatives

- **Keep the loop and fix the load race there.** Smallest change, but isolation between chambers then depends on never doing slow work on the loop, checked by hand for every new feature.
- **One core thread behind a command queue, with blocking connection threads.** No locks in the core, but it keeps one serialization point for all chambers, so a large snapshot still delays everyone.
- **A thread per loaded chamber with a mailbox.** Chamber code stays lock-free, at the price of queue and reply plumbing and a thread lifecycle tied to load and unload.
- **Entry points that take a chamber id and lock inside.** An adapter could not forget to hold the chamber, but the snapshot would have to travel through the sink and about 120 unit tests would change. `hold_chamber` is the only way to get a chamber, which gives the same guarantee.
- **A blocking send with `SO_SNDTIMEO`.** Simplest, but a send that moved one byte and then stalled was dropped after up to twice the timeout.
- **Keep odin-http and run it with several loop threads over the locked core.** Keeps the parser, but also the patches, the takeover of its sockets for SSE, and handlers that may never block.

## Consequences

One chamber no longer delays another: beside joins of a 17 MiB snapshot, events in a second chamber stayed at p99 3 ms and a worst of 20 ms. A load against a locked database waits and succeeds instead of answering 500.

Latency is at the loop's level in the median. Direct, the worst event is less steady than on the loop, 2 to 14 ms against 3 to 8 ms over five runs, likely from waking a thread per subscriber on a 4-core machine. Behind Caddy the worst event falls from about 36 ms to under 10 ms.

We own the HTTP parser. It is 355 lines for two routes and needs cookies, response headers, `HEAD` and streamed bodies for the rest, an estimated 100 lines more. The code we wrote grows by about 280 lines, while odin-http, its six patches and the use of its underscore-prefixed fields leave the build. `tests/transport` must pass against the new server before it replaces the old.

Threads cost a stack each and are capped at 1024 connections. An idle connection holds its thread for the 60 s idle timeout, so the cap is also the bound on slow clients.

The core's rules are now conventions that code review must keep: hold before use, never block while holding, never call the core from a sink. The threaded unit test and `-sanitize:thread` cover the core; they do not prove an adapter obeys.

Found on the way and still open:

- `store.write_image` checks the chamber's image quota and then writes, so two uploads on different threads can together exceed it. It needs a lock per chamber before the image routes move.
- `find_chamber` reads storage on every request for a chamber that is not loaded, now with the busy timeout when that is set.
- Whether to accept chunked request bodies. Browsers send `Content-Length` for the bodies the client makes, and Caddy forwards it.

Until the remaining routes (pages, join, images, static) migrate, the product stays on odin-http with the locked core, where the locks are uncontended.
