# 0035. Rooms and POIs keep separate props, and an update names its kind

- **Status:** Accepted
- **Date:** 2026-11-14

## Context

ADR 0034 gives POIs the same prop names as rooms: `shape`, `label`, `color`, `points` and `label_at`. Only the allowed `shape` values differ: `ellipse` is for rooms only and `point` for POIs only. Rooms and POIs are still different things, and their props may diverge later. Until v0.35 an `update` carried props but no `kind`, so with two kinds sharing prop names the server could not tell from the op which props it was reading. It had to learn the kind from its own state first.

## Decision

- In Odin, `core.Room_Props` with `Room_Shape` (`rect | ellipse | poly`) and `core.Poi_Props` with `Poi_Shape` (`rect | point | poly`) are separate members of the `Props` union. Each kind fits only its own type. Shared rules are shared procs, not shared types: polygon validation takes `is_poly` and the points.
- An `update` names the `kind` of the object it patches beside its `id` ([OPS-3c], [API-2]). The web layer parses the patch's `props` as that kind's props, just as it parses an `add` object's props by the object's `kind`. A shape the kind lacks, such as `ellipse` on a POI or `point` on a room, is `invalid_payload` (400). A missing or non-string `kind` is `invalid_payload`. A kind name outside [OBJ-6], including the withdrawn `shape`, is `unknown_kind` (422), as on `add` ([OPS-10g]).
- `core.Op` carries the named kind. `update_object` rejects `kind_mismatch` (422) when the kind differs from the live object's kind ([OPS-11]). It checks this after the unknown-id no-op ([OPS-5]) and before `immutable_field` ([OPS-10h]).
- The broadcast `op` event and the stored `ops.payload` both carry the update's `kind`, so the echoed op matches the one that was submitted. The op log is write-only, so this adds no migration beyond the branch's single `MODEL_VERSION` bump to 7.
- `Poi_Shape` lists `rect` first. A POI row stored before v0.34 has no `shape`, so it loads as a `rect`, which is how it was drawn.

## Alternatives

- **One shared `Outline_Props` with one `Shape` enum (`rect | ellipse | poly | point`).** The core would decide in `props_fit_kind` which shapes fit which kind. This is less code, but it ties rooms and POIs to a single type that every later divergence would have to untangle. Rejected by the user.
- **Kind-neutral fields resolved in the core against the stored kind.** The web layer parsed room or POI props into a neutral `Outline_Fields` carried in `Object_Patch.outline`, and `update_object` resolved them once it knew the object. This worked, but the wire hid what an op changes, and the neutral type would have grown with every divergence between the kinds.
- **The web layer looks up the object to learn its kind.** This puts domain lookups in the transport layer and races with deletes.

## Consequences

- Rooms and POIs can gain, lose or rename props independently. Each op says which kind it changes, and props are parsed once, by one rule, for `add` and `update` alike.
- Clients must send `kind` on every `update`. A stale client that omits it gets `invalid_payload`.
- Clone, free, size estimate and validation have a case for each type. While the two prop sets have the same shape, these cases are near-duplicates.
- A patch whose props fail to parse as the named kind is `invalid_payload` before the core can report `kind_mismatch`, so a mismatch is reported as such only when the props parse as the named kind or are absent.
