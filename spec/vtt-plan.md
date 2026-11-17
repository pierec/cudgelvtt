# VTT v1 Execution Plan (mothballed)

Goal: a usable v1 I can run a real playtest session with. Everything not on
the critical path to that is cut.

## Architecture snapshot

```
Browser (per player)                      Odin binary (single static executable)
+------------------+                      +------------------------------------+
| chamber/join HTML|  GET pages (SSR)     |  laytan/odin-http (pinned commit)  |
| Vite bundle      |<---------------------|  out/client assets via #load       |
|  (TS + Svelte):  |                      |                                    |
|  - domain/       |  POST /c/{id}/ops    |  chamber state (in-mem store)      |
|  - render/       |--------------------->|  op log, seq assignment, LWW apply |
|  - board/ widgets|                      |                                    |
|  - Canvas2D      |  GET /c/{id}/events  |  ./data/chambers/{id}/             |
|                  |<=====================|    chamber.db + images/            |
+------------------+   SSE op broadcast   +------------------------------------+
```

Package layout follows the hex split (spec §ARCH): a `core` package
(chamber domain; imports no HTTP/JSON/SQL — clock, config and randomness
injected), a `web` package (odin-http routes, SSE streams, JSON wire
mapping, cookies, SSR templates), and a `store` package (SQLite +
image dir). Dependencies point inward: web → core ← store. The core owns
a small persistence port (a struct of procedures, [ARCH-6]) that `store`
implements and `main` wires up, so `core` imports neither adapter.

## Stack

| Layer     | Choice                                                        |
|-----------|---------------------------------------------------------------|
| Backend   | Odin, `laytan/odin-http` (pinned), `core:encoding/json`       |
| Frontend  | TypeScript + Svelte 5 built by Vite, Canvas2D (ADR 0031)      |
| Realtime  | SSE (server->client) + POST (client->server)                  |
| Persist   | SQLite db-per-chamber (`ops` + `objects` tables); image dir |
| Deploy    | Single binary + `./data` dir; Caddy reverse proxy if public   |

## Data model

Code-first (DDD-style): the Odin types below are the model; storage tables
and wire JSON are derived mappings, edited in the same breath as the types.
`Chamber` is the aggregate root, ops are its domain events, and `chamber.db` is
the aggregate's durable log + projection.

### Domain types (source of truth)
```odin
// server/src/core: object.odin, op.odin, chamber.odin, live_chamber.odin
Object_Kind :: enum { room, line, image, note, poi }
Room_Shape  :: enum { rect, ellipse, poly }
Poi_Shape   :: enum { rect, point, poly }  // rect first: a POI stored without a shape loads as rect

Object :: struct {
    id:         string,  // client-generated
    kind:       Object_Kind,
    parent:     string,  // "" = world; else id of the containing room
    x, y, w, h: f64,     // parented: offset from parent anchor; else world.
                         // A line, and a point POI, has w = h = 0
    rot:        f64,     // degrees, clockwise around center; 0 on rooms, lines and POIs
    z:          int,     // stacking; bring-to-front = max(z)+1
    props:      Props,
}

// Each kind has its own prop type, even where two match today (ADR 0035).
Props :: union { Room_Props, Poi_Props, Line_Props, Image_Props, Note_Props }
Room_Props  :: struct { shape: Room_Shape, label, color: string, points: Maybe([]Vertex), label_at: Maybe(Label_Offset) }
Poi_Props   :: struct { shape: Poi_Shape,  label, color: string, points: Maybe([]Vertex), label_at: Maybe(Label_Offset) }
Line_Props  :: struct { width: f64, route: Line_Route, color, label: string, points: []Line_End, label_at: Maybe(Label_Offset) }
Image_Props :: struct { file: string, natural_w, natural_h: int }
Note_Props  :: struct { text, color: string, size: int }  // w,h on Object: wrap + clip

Vertex       :: struct { x, y: f64 }    // polygon vertex, fractions of the w × h box; only `poly` carries points
Label_Offset :: struct { dx, dy: f64 }  // drawn label's offset from its default position

// A line has exactly two ends. The projection stores attachments, never
// resolved coordinates; outline geometry and line paths exist only in the
// client ([ARCH-10]). Deleting an object frees the ends attached to it.
Line_Route   :: enum { straight, elbow }
Line_End     :: union { Free_End, Attached_End }
Free_End     :: struct { dx, dy: f64 }      // relative to the line's anchor
Attached_End :: struct { object: string }   // any live object but a line

Op_Type :: enum { add, update, delete, clear, meta, batch }

Op :: struct {                     // client -> server; client_id comes from the session
    op_id:    string,              // client-generated; dedupe key with client_id
    type:     Op_Type,
    object:   Maybe(Object),       // add
    id:       string,              // update/delete target
    kind:     Object_Kind,         // update: the target's kind, its props are read as that kind's
    patch:    Maybe(Object_Patch), // update
    meta:     Maybe(Meta_Patch),   // meta
    assign_z: bool,                // add without z ([OBJ-4])
    ops:      []Op,                // batch: its add/update/delete ops, in order ([OPS-12])
    effects:  []Effect,            // a delete within an applied batch: its own effects ([SYNC-11b])
}
Object_Patch :: struct {           // nil = untouched; props replaced wholesale
    parent: Maybe(string), x, y, w, h, rot: Maybe(f64), z: Maybe(int), props: Props,
    named_immutable: bit_set[Immutable_Field],  // id/kind named in a patch: rejected
}
Meta_Patch :: struct { name: Maybe(string), grid_period: Maybe(f64) }

// Server -> client domain events. A snapshot is sent once per SSE connect,
// atomically with subscription (spec [SYNC-2]); clients never resume mid-stream.
Snapshot        :: struct { client_id, name: string, meta: Chamber_Meta, seq: i64, objects: []Object, peers: []Peer }
Op_Applied      :: struct { seq: i64, client_id: string, op: Op, effects: []Effect }  // the only persisted event
Effect          :: struct { id: string, patch: Object_Patch }  // delete's changes to others: unparented children, freed line ends
Presence_Status :: enum { join, leave, rename }
Presence_Update :: struct { status: Presence_Status, client_id, name: string, count: int }  // ephemeral
Chamber_Event   :: union { Op_Applied, Presence_Update }

Chamber_Meta   :: struct { name: string, grid_period: f64 }  // mutable via meta ops
Peer           :: struct { client_id, name: string }
Stored_Chamber :: struct { id: string, meta: Chamber_Meta, seq: i64, obol_hash: Obol_Hash, salt: Obol_Salt }

Chamber :: struct {                      // aggregate root, authoritative at runtime
    using stored: Stored_Chamber,
    objects:      map[string]Object,     // projection of the op log
    recent_ops:   Recent_Ops,            // per-client dedupe record ([OPS-8])
    subscribers:  [dynamic]^Subscriber,  // core-owned handles; adapters deliver via Event_Sink
    connected:    [dynamic]Connected_Client,  // ephemeral presence
    mutex:        sync.Mutex,            // guards the chamber; residency and load state elided
}

// The persistence port: core-owned procs, no SQL types. Implemented by store/.
Storage_Port :: struct {
    user_data: rawptr,
    create_chamber, load_chamber, load_objects, load_applied_ops, count_chambers: proc(...),
    append_op: proc(user_data: rawptr, chamber_id: string, applied: Op_Applied, change: Projection_Change),
    request_flush, has_unwritten_ops, write_image, open_image, read_image_chunk, close_image: proc(...),
}
Projection_Change :: struct { meta: Maybe(Chamber_Meta), cleared: bool, upserted: []Object, removed: []string }
```
Coordinates: float world units. The grid is square; its period is chamber
meta (`grid_period`, default 10 units), changeable on the fly via a meta
op - rendering/snapping concern only, never moves objects. "1 square = 5
ft" is a display annotation. Canvas unbounded; origin wherever. Chambers unload after
an idle timeout and reload on demand; deletion is out-of-band in v1 (delete
`./data/chambers/{id}/`).

### Rooms, POIs and lines
Normative behavior lives in the spec; this section is the gist + pointers.
- **Containment** - normative: [ROOM-1..8], [OPS-10a..b]. Flat hierarchy:
  only rooms contain, and rooms never take a parent. Drop-parent = smallest
  containing room by area (tie: topmost z), judged by the object's center
  against the room's drawn outline; atomic {parent,x,y} reparent patches;
  room delete unparents, never cascades, sent to clients as `effects` in
  the delete tx; shrink-stranding accepted; children render immediately
  above their room. Containment rules live only in the client ([ARCH-10]).
- **Outlines** - normative: [ROOM-10b], [ROOM-10f], [OBJ-16]. Rooms are
  `rect`, `ellipse` or `poly`; POIs are `point`, `rect` or `poly`. A `poly`
  stores 3-64 vertices as fractions of its box, so a resize scales it. The
  server validates polygons but holds no geometry; outlines, hit-testing
  and line paths are computed in the client.
- **POIs** - normative: [OBJ-15], [OBJ-15b], [UI-26..26h], [UI-31..31e].
  Ordinary objects that replaced doors (ADR 0030) and absorbed shapes
  (ADR 0034): a dot, a box or a polygon with a label. POI geometry snaps
  to the half-grid ([UI-8c]); point and rect POIs near a room's wall land
  on it and belong to that room. Room and POI props are separate types
  that happen to match today, so an `update` names its kind (ADR 0035).
- **Lines** - normative: §LINE. Two ends, each Free (relative to the line's
  anchor) or Attached to a whole object other than a line; the projection
  stores references, so moving an object costs no line ops. Deleting an
  object converts the ends attached to it to Free at its last world
  center, in the delete tx, carried as `effects`. `straight` and `elbow`
  paths are derived on every render and clipped at the drawn outlines.
- v1 constraints: rooms, lines and POIs don't rotate ([OBJ-5b]), which keeps
  containment math pure translation; only notes and images rotate.

### Storage mapping (derived from the types)
The server secret lives in `<data_dir>/server.secret`. There is no global
chamber index: a chamber exists if its directory exists ([PER-1]), and the
[MEM-1f] count comes from scanning at boot, plus creations since.

Per-chamber `chamber.db`:
- `meta(key, value)` = chamber meta (name, grid_period, obol_hash, salt); name
  and grid_period are updated by meta ops. `seq` is the seq the projection
  reflects: 0 at creation, updated by every flush in the same transaction, and
  the only source of the chamber's seq at load, never `MAX(seq)` of `ops`
  (ADR 0041). Every key is required; a database missing one fails to load.
- `ops` = serialized `Op_Applied` rows: `seq INTEGER PRIMARY KEY` (the
  broadcast seq, assigned by the core), `op_id`, `client_id`, `type`,
  `payload` (JSON of the op), `ts`. No uniqueness constraint: the core alone
  deduplicates ops (ADR 0009). Nothing reads it back; it is kept for
  operators and truncated per [PER-4b].
- `recent_ops` = one row per applied op, a batch included: `seq INTEGER
  PRIMARY KEY`, `client_id`, `op_id`, `applied_at` (milliseconds on the
  server clock, rounded up). Each flush inserts its ops' rows and deletes
  those older than 2 minutes in the same transaction. The dedupe check is an
  in-memory record of each client's last 16 applied ops from the last 2
  minutes, rebuilt at load from this table, never from `ops`, so retried
  POSTs return the original seq whatever the op log holds (ADR 0015, ADR 0042).
- `objects` = flattened `Object` projection: one column per field (`parent`
  included, empty = world), `props` stored as JSON of the union payload.
- `PRAGMA user_version` tracks the model version; bump it when an Odin type
  changes. v1 migration policy: none - dev databases are disposable, recreate.
  It is written but never read back; a model-9 build refuses a model-8
  database because it lacks `recent_ops` (ADR 0042), as model 8 refused
  model 7 for lacking `meta.seq` (ADR 0041).
- New databases set `PRAGMA auto_vacuum = INCREMENTAL` before creating their
  tables, and the writer runs `PRAGMA incremental_vacuum` after a write that
  truncated the op log commits, so freed pages go back to the file system; a
  failed vacuum is only logged, and the next truncation frees the pages
  (ADR 0042).

### Wire mapping (derived from the types)
Ops and events serialize to JSON with the field names above; the normative
envelopes/frames are spec [API-2] and [SYNC-2..5]; only `op` sets
`id: <seq>`.

### Ops (client -> server, `POST /c/{id}/ops`)
Envelope shapes are normative: spec [API-2]. Server-side flow, all on the
single event loop (ADR 0002, 0004): validate -> assign seq -> mutate the
in-memory chamber -> queue the record for the writer thread -> broadcast ->
respond. The writer thread batches each chamber's records into one tx (INSERT
ops; upsert objects) every `flush_interval_seconds`. `clear` deletes all object
rows as one op; `meta` updates the chamber meta table in the same tx.
A `batch` applies its ops in order against the live chamber, restoring every
object it touched if one op is rejected, and is then recorded as one op with
one seq, one `ops` row of type `batch` and one combined projection change
(ADR 0038). The op body limit ([MEM-1b]) is 256 KiB, up from 64 KiB, so a
large group fits in one batch; other JSON bodies keep their 64 KiB limit.

**Apply-on-echo** ([SYNC-7], [SYNC-7b]): committed state changes only from
events; a gesture in progress is a local preview. Drags send one op on
release ([SYNC-8]), so latency shows only as a brief wait after a drop.
The client sends ops one at a time ([SYNC-10]).

### Events (server -> client, SSE)
Frames and handshake are normative: spec [SYNC-2..6] (`snapshot` first,
seq-ordered `op` events with `id: <seq>`, ephemeral `presence`, `:ka`
keepalive, reconnect = fresh snapshot, no Last-Event-ID, no `/state`
endpoint). Boards are small, so a full snapshot per connect is cheap, and
op-log truncation ([PER-4]) is invisible to clients.

### Sessions
Join flow: normative [CHAM-4..4e]. Cookie implementation:
`Set-Cookie: vtt_{chamber_id}=<client_id>.<name_b64>.<exp>.<hmac>`, scoped
`Path=/c/{id}`, HMAC over all fields plus the chamber id, using the server
secret. The same cookie authorizes the SSE stream, ops
POST, and image fetches/uploads. Renewed on each page load ([CHAM-4d]).

Use `fetch()` with a stream reader for SSE rather than `EventSource`: it
exposes the 401 status the rejoin overlay needs ([CHAM-6b]).

### Images
Upload/serve contract: normative [API-1], [API-5..7]; storage rule [PER-5].
Implementation: raw body upload saved to `images/<sha256>.<ext>`; the client
then sends a normal `add` op referencing `{ file, natural_w, natural_h }`.

## Memory & quotas

Scale check: an `Object` averages ~0.5 KB incl. heap backing and map
overhead - 1k objects ~0.5 MB, 10k ~5 MB. Object bytes are nearly free;
the axes that actually grow are loaded-chamber count, SQLite caches,
transient JSON, and arena churn. Strategy: give each axis a hard bound,
reclaim by teardown rather than per-object bookkeeping.

### Per-chamber arena
Each loaded `Chamber` allocates from its own `core:mem` virtual arena
(reserves address space, commits pages on touch). Unload = one `destroy`:
O(1), leak-proof by construction. On load, `reserve(&objects, count)` from
`SELECT COUNT(*)` to skip map rehashing. Update churn orphans arena memory,
but a session's waste is ~ops x alloc (5k ops x 200 B ~ 1 MB), and
idle-unload rebuilds from the db into a fresh arena - the normal unload
path IS the compactor.

### Quotas (enforced at op validate / upload)
Quota values, defaults and rejection behavior are normative: spec
[MEM-1a..g], [MEM-2]; op-log retention window: [PER-4]. Rate limiting is a
proxy concern.

All quota numbers are conservative starting points - measure in the
playtest and adjust to reality.

### Eviction
- Last sub leaves -> request an immediate flush ([PER-2e]).
- Idle: no subs for 15 min -> mark `Draining`, let the writer finish, then
  unload (WAL checkpoint, close db, destroy arena). A request during the
  drain cancels the unload.
- Pressure: over `max_loaded_chambers` or `max_loaded_bytes` -> drain and evict
  LRU idle chambers; never evict a chamber with live subs or unwritten ops.
- Accounting: estimated bytes per chamber = sum of applied op payload
  sizes. Crude, free, no `size_of` walking.
- Loading: a chamber page visit or join that misses the loaded chambers
  loads the chamber, as an `events` or `ops` miss does, so a flood against
  one id reads storage once per idle window rather than per request
  (ADR 0007). Lands in M2 with idle unload and pressure eviction, which
  bound the memory it costs.
- Load racing the writer: once chambers unload, a read-only load can meet
  the writer thread's last flush and fail with `SQLITE_BUSY` or
  `SQLITE_BUSY_RECOVERY` (measured in review: about a quarter of loads in a
  tight open/insert/close loop). A busy timeout would stall the event loop,
  so a load should wait for the chamber's drain to finish or retry off the
  loop instead.

### Transient memory
- `snapshot` event JSON built in a request-scoped temp allocator, freed
  after send (same pattern the old /state endpoint used).
- Images streamed from disk, never cached in memory.
- SSE: delivery must never let one stalled client hold up the others
  ([SYNC-9]). Choose the mechanism in the M0 spike (a small bounded buffer
  per subscriber is the likely fit for an event-loop server); on timeout
  drop the connection and let the client resync with a fresh snapshot.

### SQLite footprint
- `PRAGMA cache_size = -256` (256 KB) per `chamber.db` - the ~2 MB default
  x 64 chambers would exceed all object memory.
- Boot loads the `objects` projection; nothing replays the op log.
- After a permanent write failure drops a chamber's ops, its next write
  stores the full in-memory state, and the op log keeps the gap
  ([PER-2c], ADR 0012). M2 work, with the `objects` projection.
- `PRAGMA journal_mode = WAL`, `synchronous = NORMAL`: a written op survives
  a process crash, and ops not yet written may be lost ([PER-2b], ADR 0004);
  power-loss durability is not a v1 goal.
- Full-state resync (not ops-tail) means the op log is write-only, kept for
  operators. Each write truncates it inside its own transaction per [PER-4b]:
  with `seq` the chamber's seq and `slack = max(64, op_log_retain / 10)`, once
  `MIN(seq)` of `ops` is at most `seq - op_log_retain - slack`, it deletes
  every op whose seq is at most `seq - op_log_retain`, and the writer logs
  `op_log_truncated` before that write's `chamber_flushed`. The
  slack batches the deletes. The core assigns `seq` and `meta.seq` keeps it,
  so it stays monotonic even with an empty op log, and clients never see the
  truncation - resync is full-state. Trade: the log can no longer rebuild the
  projection from scratch - fine, the projection is written in the same tx
  as each op and v1 dbs are disposable anyway. Truncation does not touch the
  `(client_id, op_id)` dedupe window, which lives in `recent_ops` ([OPS-8],
  ADR 0042).

Outer rail: `MemoryMax=1G` in the systemd unit. Worst case with every quota
hit: 64 x (5 MB objects + 0.25 MB SQLite + slack) ~ 400 MB; realistic
self-host is tens of MB.

## Milestones

Milestones closed on 2026-11-15, and this section is now history. Changes
since then are small, independent branches driven by `/change`, with no
tracked backlog, and `make gate` always runs the full suite.

Each milestone is done when its scenarios are green. Selectors are pytest
marker expressions: `make test-bdd ARGS='-m "<selector>"'`.

### M0 - De-risking spike (not BDD-driven)
- [x] Pin the Odin compiler and an odin-http commit; serve a `#load`ed page.
- [x] SSE spike: unbuffered flush, 5 concurrent streams, a stalled client
      does not delay the others.
- [x] SSE behavior behind Caddy (`spike/m0/probe.py --url`).
- [x] SQLite binding spike with static linking into one binary.
- **Gate:** events reach clients <100ms after send. Fail -> hand-rolled
  HTTP/1.1 over `core:net`.

### M1 - Server foundation
Config, chamber creation, joining, sessions, pages, routes, images, plus the
minimum of SSE needed by those scenarios: the snapshot handshake, presence,
and `meta` ops.
- **Selector:** `http and (conf or cham or api)`

### M2 - The board over HTTP
Ops, validation, sync, presence, persistence, limits. No browser needed.
- **Selector:** `http and not (conf or cham or api)`
- **Gate:** kill -9 mid-session, restart: a consistent seq prefix, with at most
  about `flush_interval_seconds` of ops lost.
- [x] Passed 2026-11-10 with `tools/crash_gate.py`: one member posting about
      1000 ops/s with a subscriber attached, killed after 1.5 s and 3.2 s,
      at `flush_interval_seconds` 0.1 and 1.0. Every run left seqs 1..N with
      no gap, `objects` matching, and the restarted snapshot at seq N. Lost
      ops spanned at most 80 ms at 0.1 s and 556 ms at 1.0 s.

### Spike - Threaded transport (not BDD-driven, before M3)
Question: is a core that is safe from any thread, behind blocking connection
threads, simpler than the nbio event loop (ADR 0002), at the same latency?
Today the core is correct only because the transport runs one loop thread, so
the transport supplies the core's concurrency safety and its timers, and one
chamber's slow work delays every chamber. The loop has also cost the nbio
send-timeout watchdog and `SO_LINGER` resets (ADR 0018), deferred buffer
frees, coupling to odin-http internals and two local patches (ADRs 0008,
0013), and it keeps the chamber load from using a SQLite busy timeout. At
about 5 users per chamber and a few chambers per instance, thread count is
not a concern.

The unit of serialization is the chamber, not the process, and the choice of
transport must not shape the core.
- [x] The core is safe to call from any thread. Each loaded chamber has its
      own lock, covering apply, broadcast and the snapshot with its
      subscription ([SYNC-2]). A registry lock guards the loaded chambers
      and residency decisions and is never held while waiting for a chamber.
      Lock order: registry, chamber, writer. An adapter reaches a chamber
      only through `hold_chamber` and `release_chamber`, which pin and lock
      it, so the sweep never frees one in use. A load reads storage outside
      the registry lock. The snapshot is rendered while the chamber is held.
      The core owns its sweep thread. The writer thread is unchanged.
      Done in `src/core`, with the product still on the loop: unit tests,
      a threaded test clean under `-sanitize:thread`, and the 272 `http`
      scenarios pass.
- [x] A small blocking HTTP/1.1 server over `core:net` serves `ops` and
      `events` only (`spike/threaded/`, `make spike-threaded`): one thread
      per connection; a POST calls the core on its own thread; each
      subscriber thread drains its own byte-bounded queue and waits in
      `poll` on the socket and a wake descriptor, so a disconnect is seen at
      once. The chamber load runs on the requesting thread with
      `sqlite3_busy_timeout`. Two findings: a blocking send with
      `SO_SNDTIMEO` dropped a stalled subscriber after up to twice the
      timeout, so the send waits for writability and then sends what fits;
      and an overflow shuts the socket down to end a send in progress.
- [x] Measured 2026-11-10 with `spike/m0/probe.py --threaded` on a 4-core
      machine, 5 streams, 80-byte events. Each range is the spread over 4 to
      6 runs.

      | Server, path                     | p50 ms  | p99 ms   | worst ms |
      |----------------------------------|---------|----------|----------|
      | M0 binary, direct                | 0.7-1.0 | 3.3-3.9  | 5.5-9.3  |
      | Product on the loop, direct      | 0.9-2.0 | 2.2-5.0  | 2.5-7.5  |
      | Threaded spike, direct           | 0.9-1.5 | 2.1-6.8  | 2.4-13.9 |
      | Product on the loop, behind Caddy| 2.8-3.6 | 5.3-6.9  | 35-37    |
      | Threaded spike, behind Caddy     | 2.5-3.0 | 4.8-6.5  | 6.1-10.0 |

      The product and the spike ran the same ops over one kept-alive
      connection; the M0 binary publishes opaque bytes over a connection
      per event and parses nothing.
      A 12.8 MB flood of 60 KB ops with a stalled client: p50 10-13 ms on
      the spike and 13-15 ms on the product, so that cost is the op, not
      the transport. Overflow drop, send-timeout drop, disconnect
      detection and reconnect all work, direct and behind Caddy. Five
      kill -9 runs left a contiguous seq prefix.
- [x] Observed, not gated: p99 and worst latency in one chamber while
      another is made slow.

      | Other chamber has                | Loop p99 / worst ms | Spike p99 / worst ms |
      |----------------------------------|---------------------|----------------------|
      | nothing                          | 3.5 / 4.0           | 2.8 / 3.6            |
      | a flood with a stalled client    | 6.6 / 12.4          | 1.1 / 4.6            |
      | joins of a 17 MiB snapshot       | 719 / 960           | 3.1 / 20.2           |
      | loads against a locked database  | not run             | 2.6 / 4.2            |

      On the spike the loads waited up to 960 ms for the lock and then
      succeeded; the loop answers 500 there.
- [x] Counted. Leaves the tree: about 240 lines of stream mechanics in
      `src/web/sse.odin` (about 190 in the spike), about 130 lines of image
      download pump and watchdog (a blocking loop of about 30), the stop
      poll and sweep timers, the six odin-http patches (460 lines of diff),
      and odin-http's server itself (about 3900 lines) with the coupling to
      its internals. Enters the tree: `spike/threaded/http.odin`, 355
      lines, and an estimated 100 more for cookies, response headers,
      `HEAD` and streamed bodies. The code we wrote grows by about 280
      lines; the transport code in the binary shrinks by about 3900.
- **Gate:** latency no worse than ADR 0002's figures and a clear net
  reduction in transport code. Pass -> an ADR superseding 0002 and a
  migration of the remaining routes (pages, join, images) with the http
  scenarios and `make test-transport` as the safety net. Fail -> keep the
  loop and fix the load race there: wait for the chamber's drain, retry off
  the loop, then answer 503 `storage_busy` with `Retry-After` (needs a spec
  change).
- **Result:** passed 2026-11-10, by the user's judgment; ADR 0020 is
  accepted and supersedes ADR 0002. Medians match the loop, and behind Caddy
  the spike is better throughout. Direct, the spike's worst event exceeded
  ADR 0002's 7 ms in some runs (up to 14 ms), measured on a small laptop
  with other load, and is more than good enough. The patched library counts
  as transport code, so the transport shrinks. Isolation between chambers,
  though not gated, weighed in favour.
- [x] Migrated 2026-11-11: every route is served by `src/httpd`, one thread
      per connection, and odin-http and its six patches are out of the
      product. The 272 `http` scenarios, `make test-transport` and
      `tools/crash_gate.py` pass. `web` shrank by about 250 lines; `httpd`
      is about 465. The M0 spikes, the last code on odin-http, were
      removed 2026-11-14; git history keeps them.
- [x] Uploads to one chamber take turns in `store.write_image`, so racing
      uploads cannot together exceed the image quota.
- [x] Chunked request bodies are accepted (ADR 0022): `chunked` only, with
      bounded size lines and trailers, and 400 for malformed framing or a
      length beside the coding.

### M3 - Canvas client
Rendering, tools, containment, corridors, doors, notices.
- **Selector:** `ui and not undo`
- **Gate:** two browsers see each other's edits <200ms.
- [x] [UI-10c] (copy the obol) is a `ui` scenario, so it falls under this
      selector; M5 Phase A styles the button.
- Once M3c's scenarios exist, this selector becomes
  `ui and not undo and not mapping`.

### M3b - Image rendering
Draw images on the canvas. M3 uploads and adds dropped images but never paints
them.
- **Selector:** `(UI-15 or UI-15b or UI-15c) and ui`.
- [x] Spec ID and scenarios for drawing an image.
- [x] Fix the parked shapes-and-labels defect: draw each room and shape
      outline by its `shape` prop, and draw room labels as text ([UI-12]),
      with spec IDs and `@ui` render-list scenarios. M3c builds on both.

### M3c - Mapping refinements
Make mapping faster and more abstract, and remove the special cases. Doors
become POIs: ordinary objects with a color and a label. Corridors become
two-ended lines between objects, as in a diagram tool. Rooms and shapes can be
drawn as polygons, so a passage is just a room. Labels are edited in the
popover and can be dragged. Color and style are quick to reuse, and placing
objects stops producing strays. Redesigned mid-milestone in spec v0.21
(ADR 0030), which supersedes the v0.20 door and corridor work (ADRs 0027 to
0029).
- **Selector:** `mapping` (every new scenario carries `@mapping`).
- [x] v0.20 spec IDs, scenarios and step definitions; corridor routes, free
      door placement, door-attached corridor ends, ellipse doors and door
      labels implemented, then superseded by v0.21.
- [x] v0.21 spec IDs and scenarios approved by the user (protected files),
      then step definitions.
- [x] Lines, server side. The `corridor` kind becomes `line`, with exactly
      two ends that are Free or `{object}`, plus `color` and `label`, and no
      `manual` route. The server validates attachments as a live object
      other than a line, and an object `delete` converts the ends attached
      to it to Free at its world center. Door props, door validation,
      `effects` on `update`, and `wall.odin` are removed.
- [x] Lines, client side. A line is drawn between centers and clipped at
      the drawn outlines; an elbow is a Z along the axis on which its ends
      lie farther apart. A line is drawn by dragging, and an end attaches
      when released over an object or within one grid period of it. The
      door tool, ghost door and door gestures are removed.
- [x] Hit-testing and containment by drawn outline, for every shape
      ([UI-7c], [ROOM-2]).
- [x] POIs: the kind, the POI tool, drawing, and color in the
      popover.
- [x] Polygon rooms and shapes: validation, drawing by clicks (reusing the
      old corridor click-drawing), and dragging, inserting and removing
      vertices.
- [x] Labels: a popover label field for rooms, shapes, POIs and lines;
      default positions; and dragging a selected object's label (`label_at`).
- [x] Color history. Each chamber keeps the last 16 distinct committed colors
      in this browser's `localStorage`, keyed by chamber id; a committed
      color moves to the front. A swatch row under every color input applies
      a color in one click.
- [x] Paintbrush tool ([UI-1]). The first click picks up the source object's
      style; each later click applies it, one `update` per object; Esc or
      another tool drops it. Only the fields both kinds share apply ([UI-23b]).
- [x] Fewer accidental placements. Tools stay active after placing, and each
      new object becomes the only selection when its `add` event arrives.
      Clicks that create nothing new select instead ([UI-24c] to [UI-24f],
      [UI-26b]). Worth doing first among these: it is the most frequent
      annoyance.
- [x] Size readout. While a room or shape is drawn or resized, the client
      shows `<w> × <h>` in world units next to it ([UI-25]).
- [x] One-shot placing tools (spec v0.22). After placing an object, or
      selecting one with a placing tool, the select tool comes back, as in
      Excalidraw, so a just-placed object can be dragged at once. A
      `keep tool` toggle keeps the tool for repeated placement ([UI-24g]
      to [UI-24i]; [UI-24] withdrawn).
- [x] POIs snap to room walls (spec v0.23). A POI placed or
      dropped within one grid period of a room's outline is centered on the
      outline point nearest the grid; the nearest outline wins, then a room
      containing the POI, then the topmost ([UI-26c] to [UI-26e]).
- [x] Narrower wall snap and drag preview (spec v0.24). Wall snapping
      reaches 0.4 of a grid period, so the cell beside a wall stays on the
      grid; a dragged POI shows where it will land ([UI-26c], [UI-26f]).
- [x] Wall-snapped POIs belong to their wall's room (spec v0.25),
      even on a wall shared with a smaller room ([UI-26g]).
- Spec IDs affected (spec v0.21): see its decision log entry. New:
  [ARCH-10], [OBJ-14], [OBJ-14b], [OBJ-15], [OBJ-16], [OBJ-17],
  [ROOM-10f], [LINE-*], [OPS-10w] to [OPS-10z], [UI-2c], [UI-7c],
  [UI-17e], [UI-26] to [UI-31c]. Withdrawn: wall addressing, doors and
  every [CORR] ID. Still from v0.20: [UI-22] to [UI-25d].
- ADRs: 0030 accepted, superseding 0027, 0028 and 0029.

### M4 - Undo and playtest polish
- **Selector:** `undo`, then the full suite.
- [x] POIs absorb shapes (spec v0.34, ADR 0034). The `shape` kind and tool
      go; a POI is a `point`, `rect` or `poly`, placed and drawn by the POI
      tool, and POI geometry snaps to the half-grid. New scenarios carry
      `@poikinds`.
- [x] Updates name their kind (spec v0.35, ADR 0035). Rooms and POIs keep
      separate prop types, so an `update` names the kind it patches and a
      mismatch is `kind_mismatch`.

### M5 - Look & feel (not BDD-driven)
The visual identity from `spec/vtt-visual-design.md`, following mock variant
A (its mocks were retired after review, visual design decision 36). Token-driven and CSS-mostly; no canvas
rendering changes and no new scenarios. Phase A touches files disjoint from
M3/M4 and may run any time; Phase B waits for M3's chrome.
- **Selector:** the full suite. `make gate MILESTONE=M5` guards each commit
  against regressions; `FINAL=1` needs M4 done. Design is verified by review,
  not by scenarios, so `/milestone` does not drive this one.
- [x] Groundwork: `look.css`, woff2 and WebP live under `client/` and are
      bundled into `out/client/` (ADR 0031); `static_asset` serves them as
      `text/css`, `font/woff2` and `image/webp`;
      `tools/shots.py` screenshots the surfaces into `out/shots/`.
- [x] Phase A, threshold pages: `look.css` with the token block, a flat
      background and the double-rule motif (no grain or vignette, visual
      design decision 31); Pirata One and IM Fell English embedded
      as woff2. Landing and join restyled to mock A with the verbatim copy
      and DOM contract; capitalized labels and "Thy name"; no chamber-name
      placeholder; `landing.js` hides both forms on the obol reveal; page
      object locators in `tests/steps/chamber.py` follow the new names.
      Includes the review decisions: `--wound` error text, split wordmark,
      wide hero band, top-aligned panels, and the obol reveal with its own
      box and Copy button.
- [x] Canvas background `--paper` (light) and a grid in a dark token at low
      alpha, read from CSS custom properties, drawn at the chamber's
      `grid_period`; object outlines and labels stay legible on it. The
      void canvas was tried and dropped (visual design decision 30).
- [x] Phase B, board chrome (after M3): header, tool rail, popover, banner,
      indicator and notices adopt the palette and motif through class hooks
      and `look.css` only; no DOM restructuring, accessible names unchanged.
      Tool icons, a void disconnected banner, lining figures in inputs,
      themed native controls.
- [x] Phase C, decoration: an optimized WebP derivative of the vanitas
      (`spec/design/605544slsdl.jpg`) as the hero on landing and join, a
      favicon cropped from it, and a root `NOTICE` with its confirmed
      attribution and source URL. Pages read fine with images disabled.
- [x] Screenshot review, first round (visual design decisions 32–35, spec
      v0.27): a 4:3 hero at 24rem in the same place on every threshold page,
      the layout top-aligned; smaller board labels; no tool icons; no share
      panel ([UI-10] withdrawn); the wordmark links to the landing page
      ([UI-32]); a default color swatch in the popover ([UI-22d]).
- **Gate:** human screenshot review of landing (initial, error, reveal),
  join (initial, error), and board, desktop plus one narrow width.

### M6 - Release readiness
- **Selector:** the full suite.
- [ ] README: build, run, Caddy snippet, backup procedure.
- [ ] Make the network-failure path testable: an op or upload that never reaches the server shows the disconnected banner and resyncs, with no refusal notice (UI-11). Prefer a test proxy the steps can manipulate to induce real network failures over a fetch hook in the page; then add the scenario.
- **Gate: run a real game session with players.** Then v1.

## Rough total: ~2-3 weeks part-time.

## Risks (retired early where possible)

| Risk                                    | Mitigation                                  |
|-----------------------------------------|---------------------------------------------|
| odin-http buffers/breaks SSE            | M0 spike; hand-rolled `core:net` fallback   |
| Client sprawls                          | Typed, framework-free domain; Vitest (0031) |
| npm supply chain                        | Pinned lockfile, npm ci, 7-day min age (0031) |
| Scope creep                             | Exactly 5 object kinds; cut line below      |
| SSE buffered by a proxy in deploy path  | Test real deploy path in M0, not at launch  |
| SQLite binding immaturity / build pain  | M0 spike; static amalgamation keeps one binary |

## v1 cut line (explicitly NOT building)

See the non-goals list in the spec. Fast-follow candidates: live drag,
live cursors, a way to recover a lost obol.

---

**Mothballed 2026-11-17.** This was the sequencing document for building v1;
its milestones are done and it no longer drives development. The scenarios in
`tests/features/`, the statements in `spec/vtt-spec.md`, and the records in
`spec/adr/` are the sources of truth. This file is kept for the history of the
spikes and milestones, including the references to it in accepted ADRs and the
defects log. Do not use it to plan or justify new work.
