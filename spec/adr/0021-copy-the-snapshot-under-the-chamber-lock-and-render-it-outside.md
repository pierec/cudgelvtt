# 0021. Copy the snapshot under the chamber lock and render it outside

- **Status:** Proposed
- **Date:** 2026-11-11

## Context

ADR 0020 renders a subscriber's snapshot while the chamber is held, which makes [SYNC-2] hold trivially. Rendering a 24 MB snapshot took 4.1 to 5.2 s in the debug build, and for that long every member of the chamber waited and the subscriber had no response head. The reconnect scenario of [SYNC-9b] failed against the harness's 5 s wait, on the event loop as well.

## Decision

`core.subscribe` returns a snapshot that is a copy, made in the caller's allocator while the chamber is held. The adapter releases the chamber, sends the response head, renders the snapshot on the subscriber's thread, sends it, and only then drains the subscriber's queue. Events applied after the snapshot's seq wait in that queue, so the stream still carries the snapshot followed by every later event in order.

The copy lives in an arena that is freed as soon as the frame is rendered, and the frame is freed once it is sent, so a stream holds neither for its lifetime.

`src/json_text` installs a JSON marshaller for strings that writes each run of plain characters whole. Its output is byte for byte what the stock marshaller writes; a unit test compares the two.

This amends the snapshot rule of ADR 0020 and leaves the rest of it standing.

## Alternatives

- **A longer harness wait for the scenario.** Hides the stall the members of the chamber see.
- **Send the head while holding the chamber, then render.** Fixes the head but not the stall, and blocks on a socket with the chamber held.
- **Render under the lock into the queue and release.** What ADR 0020 did.
- **Build the test binary with optimizations.** The scenario passes, but the build takes 31 s instead of 4 s and the stall remains in proportion.

## Consequences

A large join no longer stalls its chamber: the lock is held for the copy only. The response head arrives at once.

Events that arrive while the snapshot renders count against the subscriber's 1 MiB queue bound. A chamber busy enough to queue that much during one render drops the joining subscriber, which then retries; before, writers waited instead. With ops of a few hundred bytes this needs thousands of ops within one render.

A join briefly holds the copy and the rendered frame together, about twice the snapshot's size, as it held the frame and its queued copy before.

Every JSON string in the process, in `web` and `store`, goes through the new marshaller.
