# 0068. Render each event once and cap an op's event at 1 MiB

- **Status:** Proposed
- **Date:** 2026-12-05

## Context

ADR 0067 bounded a chamber's state but left two items open: an op event frame over the 1 MiB stream bound drops every subscriber, and op events are rendered once per subscriber under the chamber lock.

The core delivers an event to each subscriber's sink in turn while it holds the chamber (ADR 0020). Each sink rendered the event into its own scratch buffer and then checked the bound. A subscriber that keeps up has an empty queue, so any frame over 1 MiB doomed every subscriber, the author included. Each of them then resynced, which pauses edits, costs every member their undo history, and makes the server copy and render one snapshot per member (ADR 0021).

An event can be far larger than the op that causes it:
- a delete's line conversions carried each freed line's full props, label included ([LINE-4b] before v0.112);
- a room delete lists every child's id ([ROOM-6d]), and a frame delete releases every child ([FRAME-7b]);
- the stream re-escapes text. On the debug build, a note of 250,000 DEL characters, a 250 KB op, arrived as a 1.5 MB event. Cyrillic text grows about threefold and CJK twofold; ASCII and Latin-1 do not grow.

Measured on the debug build:

| Setup | Result |
|---|---|
| A note with 6 attached lines, each labelled 200,000 characters, deleted with 3 members connected | Every stream closed |
| The same with 5 lines, about 1.0 MB | No stream closed |
| 60 such lines, 12 MB and under the default quota, deleted with 30 members connected | The chamber held for 6.7 s; resident memory up 390 MB, from 86 to 474 MB, before any reconnect |

A first version of this decision admitted any one event into a backlog at or under 1 MiB. A member still receiving a 12 MB delete was then cut off by whatever event came next, and repairing that rule needed exceptions for large frames whose memory and behaviour were hard to state. A large event also stalls every member on a slow link for as long as it takes to arrive. The aim settled on instead: bounded resources, and no member's change able to knock the others off the board.

## Decision

- Each event is rendered once into an immutable, reference-counted frame. Every subscriber's queue holds a reference to that frame, not a copy ([ARCH-14]). The web adapter gives the core one event renderer at startup; the core still knows nothing of JSON or SSE ([ARCH-1]).
- An op's event is rendered before the core commits the op, whether or not anyone is subscribed. If the frame is larger than 1 MiB, the core rolls the op back, as it does for the state quota ([MEM-1j]), and rejects it with `event_too_large`, status 422 ([SYNC-9c]). Otherwise it assigns the seq, hands the op to storage and broadcasts that frame. Presence and beckon events are rendered once per broadcast and are not capped, since they are small by construction.
- ADR 0069 makes a delete's event small, so the cap is reached only by extreme ops, such as a delete freeing about ten thousand lines or a note of characters the stream writes six bytes for one.
- A subscriber's backlog counts every byte of the frames accepted for it that has not yet been written to its socket, including the unwritten part of the frames its thread is writing now. When an event arrives, a subscriber whose backlog is over 1 MiB (strictly greater) is doomed; otherwise the frame is accepted. No op event exceeds 1 MiB, so one event never puts a caught-up subscriber past the bound, and a stalled subscriber is still dropped ([SYNC-9]). The bound and the cap are one constant in the web adapter, not config keys.
- No stream keeps a buffer sized to an event after the event is sent.
- The render stays under the chamber lock. The store already serialises the same op there for the op log.

This amends the queue rule of ADR 0020, "a subscriber's thread drains a byte queue bounded at 1 MiB", and leaves the rest of ADR 0020 standing.

## Alternatives

- **Carry events of any size and refine the stream rule**, by admitting a frame over the bound while it is pending or by leaving the largest pending frame out of the backlog. Each still drops a reader when two large events meet a third, holds up to two large events per chamber, and leaves members on slow links waiting behind a 12 MB event.
- **Drop only a subscriber that makes no progress**, by the write timeout alone. Any event gets through, but a reader that trickles bytes pins every frame its chamber broadcasts, without limit.
- **Estimate an event's size in the core.** This needs no renderer before the commit, but the estimate must either model JSON escaping, which the core does not know, or be loose enough to refuse ordinary text.
- **Give the stream bound headroom over the cap**, such as 2 MiB. Ordinary events stay at or under about 768 KiB, a 256 KiB op body re-escaped threefold ([MEM-1b]), so headroom would only help a reader under a burst of ops, which is the reverse proxy's to limit.
- **Split an oversized event across several seqs.** This breaks one op, one seq and one event ([SYNC-3]), and shows members a half-applied delete.
- **Limit event bytes per second per chamber or member.** This would also stop a flood of ordinary ops from cutting off slow readers, but op rate limiting is a non-goal left to the reverse proxy.

## Consequences

- A large op costs one render and one frame, whatever the number of subscribers.
- A chamber's subscribers share frames, so the memory its streams pin is about its slowest subscriber's backlog: at most 1 MiB plus one event of at most 1 MiB.
- Every op is rendered, even with nobody subscribed, and an op the cap refuses still costs one render under the lock.
- A member whose delete is refused can delete the attached lines or children first, in smaller steps.
- A member who sends changes faster than another member's connection takes them can still get that member disconnected. That is the known limit of leaving op rate limiting to the reverse proxy.
- Left open:
  - a snapshot re-escapes text as events do, so it can be several times its chamber's estimated state, where ADR 0067 assumed about twice;
  - ids have no length cap of their own;
  - a rendered frame keeps its string builder's spare capacity, while the backlog counts only its length;
  - each frame goes out in its own sends with `TCP_NODELAY` on, where a subscriber's whole queue used to go out in one.

  Revisit these if a measured snapshot or burst still costs a chamber noticeably.
