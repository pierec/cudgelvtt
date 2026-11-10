# 0010. Stream images through the storage port and take over the socket for them

- **Status:** Accepted
- **Date:** 2026-11-09

## Context

[ARCH-3] lists `load_image(file) → bytes`, but the plan (`spec/vtt-plan.md:243`) says "Images streamed from disk, never cached in memory". The two disagree.

The first implementation followed ARCH-3 literally: the port read the whole file and `body_set` copied it into the response buffer. Forty unread fetches of one 10 MiB image took the server from 13 MB to 1106 MB RSS, about 27 MiB each, so any member could exhaust memory. `odin-http` has no streaming API: a response is one buffer, and `respond_file` also reads the whole file.

## Decision

The storage port streams. `open_image(chamber_id, file) → {reader, size}`, `read_image_chunk(reader, buffer) → count`, and `close_image(reader)` replace the whole-file read. `Image_Reader` is an opaque `distinct rawptr`, so no path, handle type, or file concept reaches the core or the web adapter ([ARCH-6b]). The core's `load_image(file)` validates the name and returns an `Image_Source` (reader, format, size) in place of bytes. The store does not rely on that check: as ADR 0007 requires for chamber ids, `write_image` and `open_image` refuse a chamber id or file name that is not a single plain path segment, and answer `failed`. This departs from ARCH-3's `load_image(file) → bytes` to satisfy the plan. The spec wording awaits a user decision.

The web adapter takes over the socket for an image fetch, as 0002 does for SSE, but for a finite body rather than a stream. It writes the heading with `Content-Length`, moves the bytes out of `_buf`, and sends 64 KiB at a time, reading the next chunk only after the previous one is accepted. A finished download calls `respond` with an empty body, so keep-alive survives. A failed one sets `Will_Close` first. HEAD answers the heading alone through the ordinary path.

A send is not all-or-nothing, so each partial send restarts a stall timer. The download is dropped only when the socket accepts no bytes for `IMAGE_STALL_TIMEOUT` (15 s, a named constant, not a config key). It does not reuse `sse_write_timeout_seconds`, which belongs to [SYNC-9] and cut off honest slow readers. The download sets `SO_SNDBUF` to 128 KiB, because a send completes only once the socket has drained and the autotuned buffer grows to megabytes, which makes a steady slow reader look stalled. The call goes straight to `setsockopt` because `core:net`'s `set_option` misreads integer values for this option.

Chunk reads are synchronous on the loop, which 0004 allows for image files.

## Alternatives

- **Whole-file read behind a server-wide byte bound.** Keeps ARCH-3's shape and needs no takeover, but refuses fetches under load and still copies the file twice.
- **Path from the port into `respond_file`.** Puts a file path in the web adapter, against [ARCH-6b], and `respond_file` reads the whole file anyway.
- **Patch or fork odin-http for streaming bodies.** Rejected for the reasons in 0008.

## Consequences

Memory per fetch is one 64 KiB buffer, measured flat with forty unread fetches of a 10 MiB image. A reader that stops reading holds that buffer, its socket, and one file descriptor for the image for up to 15 s. A very slow reader whose socket accepts nothing for 15 s is still dropped: on loopback, 30 KiB/s and above completed 10 MiB, while 10 KiB/s and below were cut off.

The takeover uses odin-http's underscore-prefixed fields (`_buf`, `_conn`, `_response_write_heading`), as 0002 does, which is why the commit is pinned. A synchronous disk read on the loop delays other chambers for a chunk's duration.

ARCH-3 needs a user decision: reword it to a streaming `load_image`, or accept the whole-file read and a different bound. Revisit if odin-http gains streaming responses or reads move off the loop.
