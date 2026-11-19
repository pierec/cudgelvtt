# 0048. Keep the skull in chamber meta

- **Status:** Accepted
- **Date:** 2026-11-19

## Context

The board header gains a shared skull beside the roster count ([SKULL-4]). Its lit state must be the same for every member, survive a reload and an SSE snapshot, and arrive as an applied op event like other chamber meta ([SKULL-2], [SKULL-9]). Chamber meta already travels in the snapshot as `meta: {name, grid_period}` ([SYNC-2]) and in `meta` op patches ([OPS-7]), and is persisted as key/value rows in the chamber's SQLite `meta` table. Adding `skull` therefore changes both the wire format and the storage format.

Chambers stored before this change have no `skull` row. They must still load: the board shows the skull off, and a later toggle must write the new key without an operator-run migration. The playful notice naming the actor is chosen by each client from a built-in list ([SKULL-10], [SKULL-12]), so no notice text belongs in either format.

## Decision

Add one boolean `skull` to chamber meta in the core, to the `meta` field of snapshots and to `meta` op patches. A new chamber starts with `skull = false`. A stored chamber or an incoming snapshot without the field is read as skull off; the client normalises a missing field to `false` as well.

On write, persist `skull` with `INSERT OR REPLACE INTO meta (key, value)` alongside `name` and `grid_period` on every recorded meta change. An old chamber therefore gains the key on its next meta write, and a chamber that has never been toggled still reads back as off. The op event carries only the boolean patch; phrase selection stays in the browser, and no notice text is stored or sent.

No dependency changes, and no dependency direction changes: the core still owns the meta type and the storage port, and the web and store adapters still depend inward.

## Alternatives

- **A separate `skull` row or table with its own read path.** It would keep `Chamber_Meta` unchanged, but would add a second load and a second write for one boolean and would leave the snapshot shape inconsistent with the op patch. Rejected.
- **A one-off migration script over existing chambers.** It would make the key present everywhere, but needs an operator step and a default anyway, and blocks startup until every data directory is visited. Rejected in favour of lenient reads plus UPSERT.
- **Sending the chosen phrase or the acting member's name on the op event.** It would spare each client a phrase list and a peer lookup, but duplicates randomisation, ties the UI to server phrasing and puts user-visible text on the wire. Rejected.
- **A per-member skull preference in the browser.** It would avoid op traffic, but would not be shared or consistent across members, which is the point of the control. Rejected.

## Consequences

Old chambers open with the skull off and acquire the key the next time any meta op is written. A stale client that sends a snapshot without `skull` is read as off by the new client code; the store and domain unit tests cover that compatibility because a black-box scenario cannot remove a field from persisted chamber data. The op patch stays a small boolean, so dedupe, seq ordering and persistence need no new rules. Revisit this record if skull state needs more than a boolean, or if a stricter storage decoder makes lenient reads impossible.
