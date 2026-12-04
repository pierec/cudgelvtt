# 0067. Bound a chamber's state by its estimated bytes

- **Status:** Proposed
- **Date:** 2026-12-04

## Context

A security audit found that one member could exhaust the server's memory and stall a chamber. The quotas left a chamber's state unbounded: [MEM-1a] caps the number of objects and [MEM-1b] the size of one op, but no string inside an object, whether note text, label, `parent` or `id`, has a limit. That allows 10,000 objects of about 256 KiB each, roughly 2.4 GiB per chamber. A chamber with an event stream is never evicted ([MEM-4b]), and every join copies the whole state and renders it, holding about twice its size for a while (ADR 0021). The mothballed plan budgeted about 5 MB of objects per chamber under a 1 GiB memory rail. Unbounded strings break that budget.

The audit also found deletes doing quadratic work under the chamber lock. Measured in an optimized build, a batch of 2,000 deletes among 10,000 objects held the lock for 0.67 s, and 8,000 deletes for 1.9 s. Each delete scans every object for attached lines, and a room delete also scans its children list for each object. A member who selects a few thousand objects and presses Delete hits this too.

The audit recommended a total state quota, a shared or streamed snapshot, an op complexity budget, set-based deletion, and backpressure against a memory budget. The threat model is about 5 good-faith collaborators, any of whom may change anything in their chamber (§GOAL). A member can already wreck their own chamber's content. The new harm is server-wide: running out of memory takes down every chamber.

## Decision

- A chamber's state has one byte quota, `quotas.chamber_state_bytes`, with a default of 16 MiB ([MEM-1h]). It is measured by the estimate the core already keeps for eviction: the bytes of each object's id, parent, prop strings and nested arrays, plus a fixed allowance per object ([MEM-1i]). The spec names what is counted, not the constants.
- An `add`, `update` or `batch` that leaves the estimate over the quota and larger than before it is rejected with `state_quota_exceeded` (422). A batch is judged once, after its last op ([MEM-1j]). A chamber already over the quota, for example after the operator lowered it, still loads and applies ops that leave it no larger ([MEM-1k]).
- The quotas the core enforces, and the byte estimate, are decided in one core module ([ARCH-13]). Op handling, subscription, chamber creation and image storage ask that module. Only the body-read bounds in the web adapter and the image-bytes check in storage stay outside it.
- Deletes find children through an index by parent and attached lines through an index by target, and test deletion targets with a set. A delete then costs what it touches. This is internal and has no spec statement.
- `max_loaded_bytes` stays an eviction trigger. Memory across chambers is left to the operator: danake mode, `quotas.chambers`, and the reverse proxy's connection limits. An informative line in §MEM says so.

## Alternatives

- **Per-field caps on note text, labels and ids.** These are predictable, and the note editor could enforce them. But they do not bound the total: 10,000 notes of 64 KiB is still 640 MiB. They would also cut off legitimately long notes and need several statements.
- **An op complexity budget** capping batch size, touched objects, effects and event bytes. It would refuse legal actions that no member can split up, such as deleting a room with many children, and the quadratic code would stay in place under the cap. Indexes remove the cost instead.
- **Refusing work server-wide once loaded bytes pass `max_loaded_bytes`.** This would be a real backstop for a public server in free mode. But members of a small chamber would be refused because some other chamber is large, and the estimate is not the process's memory. A cap across chambers is already a §GOAL non-goal.
- **A shared or streamed snapshot.** One rendered snapshot per chamber seq would help when many members reconnect at once. It would not stop an attacker, who can hold a different seq on each slow stream. Changing it would also mean superseding ADR 0021. The quota bounds each join's cost instead.
- **A default of 8 MiB**, which is `max_loaded_bytes` divided by `max_loaded_chambers`. It halves the worst cases but leaves less room for text. The user chose 16 MiB for headroom.

## Consequences

- A chamber's state is bounded at 16 MiB of estimate by default. The worst case for one chamber is its state plus 32 simultaneous joins each holding about twice that: roughly 1 GiB. Idle chambers are still evicted down to `max_loaded_bytes`.
- A public server in free mode can still run out of memory through many chambers with streams open: 64 full chambers is about 1 GiB. Operators who expose the server should use danake mode and proxy connection limits.
- Members cannot predict exactly when the quota trips, because of the per-object allowance. A note edit refused at the quota loses its typed text, as a `payload_too_large` refusal already does.
- The estimate is now something operators configure against. Changing its constants changes what fits, so it is no longer free to retune.
- Scenarios that build large chambers on purpose, such as the [SYNC-9] stall scenarios, configure a larger quota.
- Left open: an op event frame over the 1 MiB stream bound drops every subscriber; op events are rendered once per subscriber under the lock; the op log may hold about 25 GiB of disk per chamber at the default `op_log_retain`. Revisit if members report refusals at the default, or if a measured slow path remains after the indexes.
