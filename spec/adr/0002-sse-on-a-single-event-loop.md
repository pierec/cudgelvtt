# 0002. Deliver SSE from one event loop with a bounded queue per subscriber

- **Status:** Superseded by 0020
- **Date:** 2026-11-09

## Context

[SYNC-9] requires that a stalled client never hold up the others, and the plan left the mechanism to the M0 spike. odin-http cannot stream through its public API, and it pins each connection to one of several event-loop threads, while a POST on one thread must reach subscribers on all of them.

The plan's `Chamber` carries `mu: sync.Mutex` for a single writer.

## Decision

Run the server with `thread_count = 1`. All chamber mutation and broadcast happen on that loop, so ordering and the snapshot-with-subscribe atomicity of [SYNC-2] need no lock. This deviates from the plan's mutex.

An SSE handler takes over its socket: it writes the heading through `_response_write_heading`, moves the bytes out of `_buf`, and sends with `nbio` itself. A pending `recv` detects disconnects. To finish, it sets the connection to `Will_Close` and calls `respond`, so odin-http still does the teardown. The stream is close-delimited, with `connection: close`.

Each subscriber has one in-flight send and a byte-bounded queue. A subscriber is dropped when the queue would exceed 1 MiB or a send has not completed in 5 s, and resyncs on reconnect with a fresh snapshot. Both limits are starting points.

Measured on 5 streams over loopback with no disk cost: p50 about 1.5 ms, worst about 7 ms. The other streams kept that latency during a 12.8 MB flood with a stalled client attached. Overflow drop, send-timeout drop, disconnect detection, and reconnect all worked.

## Alternatives

- **Multiple event-loop threads with cross-thread `nbio.exec`.** Unneeded at about 5 users, and it would bring back the locking.
- **A blocking writer thread per subscriber.** Simple isolation, but more threads and stacks for no latency benefit.

## Consequences

Anything slow on the loop delays every chamber, so SQLite commits are the tail (see 0003) and any future heavy work must leave the loop. Using the underscore-prefixed fields couples us to odin-http internals, which is why the commit is pinned.

Behind Caddy 2.11.7 with a plain `reverse_proxy` and no flush settings, SSE is not buffered. With write-behind storage, 5 runs of 4000 events showed p50 about 4.4 ms, p99 about 7 ms, and a worst main-series event of 19 ms; the worst event in any series was 36 ms. Overflow drop, send-timeout drop, disconnect detection, and reconnect all work through the proxy. A stalled client takes longer to reach the limits there, because Caddy absorbs some data first.

Open: restarting on the same port sometimes fails with `Address_In_Use` right after the previous process exits, in 5 of 38 restarts. The bind succeeded about a second later, and `SO_REUSEADDR` is set. The cause is not established. The product should retry its bind briefly at startup, since the acceptance harness restarts on the same port.
