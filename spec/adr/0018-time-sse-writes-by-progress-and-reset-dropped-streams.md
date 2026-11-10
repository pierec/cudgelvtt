# 0018. Time SSE writes by progress and reset dropped streams

- **Status:** Superseded by 0020
- **Date:** 2026-11-10

## Context

ADR 0002 drops a subscriber when its queue would exceed 1 MiB or "a send has not completed" within the write timeout, using nbio's per-send timeout. Making [SYNC-9b] pass exposed three problems with that mechanism:

- **Close took too long.** A dropped stream closed gracefully, so the kernel still had to deliver the megabytes already in its send buffer. A client that resumed reading behind a small receive window saw the close only after many seconds, and the server held that buffer the whole time.
- **The timeout measured the wrong thing.** It bounded the whole send, so a large snapshot, such as 24 MB after 400 large notes, timed out against a client that was reading steadily. The reconnecting member was dropped again before the snapshot arrived.
- **nbio could crash the server.** nbio implements send timeouts as io_uring linked timeouts. When a linked timeout races its send's completion, the kernel reports `ENOENT`, and nbio panics with "unexpected nbio.link_timeout() error". This was observed while sending a large snapshot.

## Decision

- Send SSE bytes with `all = false`. Each completion records progress, and the remainder is sent again.
- Remove the per-send timeout. A watchdog timer per stream, armed while a send is pending, drops the subscriber once the stream has made no progress for `sse_write_timeout_seconds`. Removing a pending send with `nbio.remove` is safe at any point in the race.
- When dropping for a stall (queue overflow, send error, or no progress), set `SO_LINGER {1, 0}` first, so that the close resets the connection and discards unsent bytes. A drop caused by the client disconnecting still closes gracefully.

The 1 MiB queue bound and the drop-and-resync model of ADR 0002 are unchanged.

## Alternatives

- **Keep the whole-send timeout and raise it.** This only moves the threshold, because a big enough chamber still times out a healthy reader, and the nbio panic stays reachable.
- **Patch nbio to accept `ENOENT` and `EALREADY` from linked timeouts.** That is the right upstream fix, but nbio is part of the Odin compiler's core library rather than our pinned odin-http, so a local patch would mean vendoring the core library.
- **Shrink `SO_SNDBUF` on SSE sockets instead of resetting.** This reduces the backlog, but the close still waits for a client that may never read again.

## Consequences

A stalled subscriber is closed within about the write timeout, and its kernel buffers are freed at once. Healthy clients receive snapshots of any size. Each stream has one more timer while it writes. A reset can discard the last frames a slow client would otherwise have read, which is harmless because it resyncs from a fresh snapshot. Image downloads use the same pattern, partial sends timed by a per-download watchdog against `IMAGE_STALL_TIMEOUT`, so no nbio linked timeouts remain on the server path. Revisit this if nbio fixes linked timeouts, in which case per-send timeouts with `all = false` would remove the need for the watchdog.
