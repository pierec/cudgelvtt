# VTT v1 Execution Plan

Goal: a usable v1 I can run a real playtest session with. Everything not on
the critical path to that is cut.

## Architecture snapshot

```
Browser (per player)                      Odin binary (single static executable)
+------------------+                      +------------------------------------+
| chamber/join HTML|  GET pages (SSR)     |  laytan/odin-http (pinned commit)  |
| canvas.js (ES    |<---------------------|  static assets via #load           |
|  modules, no     |                      |                                    |
|  bundler)        |  POST /c/{id}/ops    |  chamber state (in-mem store)      |
|  - model.js      |--------------------->|  op log, seq assignment, LWW apply |
|  - renderer.js   |                      |                                    |
|  - sync.js       |  GET /c/{id}/events  |  ./data/chambers/{id}/             |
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
| Frontend  | Vanilla JS ES modules, Canvas2D, zero build step              |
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
Object_Kind :: enum { room, corridor, image, note, shape }
Shape       :: enum { rect, ellipse, triangle, hex }

Object :: struct {
    id:          string,  // uuid
    kind:        Object_Kind,
    parent:      string,  // "" = world; else id of containing room
    x, y, w, h:  f64,     // parented: offset from parent anchor; else world
    rot:         f64,     // degrees, around center (rooms & corridors: always 0 in v1)
    z:           int,     // stacking; bring-to-front = max(z)+1
    props:       Props,
    updated_seq: int,     // last op touching it (LWW/debug)
}

Props :: union { Room_Props, Corridor_Props, Image_Props, Note_Props, Shape_Props }
Room_Props     :: struct { shape: Shape, label: string, color: string, doors: []Door }
Corridor_Props :: struct { points: []Corridor_Point, width: f64 }
Image_Props    :: struct { file: string, natural_w, natural_h: int }
Note_Props     :: struct { text, color: string, size: int }  // w,h on Object: wrap + clip
Shape_Props    :: struct { shape: Shape, color: string }

// Corridor points are anchor-relative Free points or Attached references
// resolved against room geometry at read time (spec §CORR). The projection
// stores references, never resolved coordinates.
Corridor_Point :: union { Free_Point, Attached_Point }
Free_Point     :: struct { dx, dy: f64 }
Attached_Point :: struct { room: string, side: Compass, t: f64 }

// Doors are room features (not objects): they live in room space and follow
// room geometry. The renderer resolves `side` to an edge/angle per shape.
// Doors are numbered per room (n = max(live n)+1) so players can say
// "door #3"; there are no door kinds in v1 (spec [ROOM-11b]).
Compass   :: enum { N, NE, E, SE, S, SW, W, NW }
Door :: struct {
    side: Compass,  // which wall
    t:    f64,      // 0..1 position along that wall (ignored for ellipse)
    n:    int,      // per-room number, unique among live doors
}

Op_Type :: enum { add, update, delete, clear, meta }

Op :: struct {                // client -> server
    op_id:     string,        // client uuid; idempotency key
    client_id: string,
    type:      Op_Type,
    object:    Maybe(Object), // add
    id:        string,        // update/delete target
    patch:     Object_Patch,  // update: partial fields; meta: chamber meta
}

// Server -> client domain events
// Snapshot is sent once per SSE connect, atomically with subscription
// (spec [SYNC-2]); clients never resume mid-stream.
Snapshot        :: struct { client_id: string, meta: Chamber_Meta, seq: i64, objects: []Object, peers: []Peer }
Op_Applied      :: struct { seq: i64, client_id: string, op: Op, effects: []Effect }   // the only persisted event
Effect          :: struct { id: string, patch: Object_Patch }
Presence_Status :: enum { join, leave }
Presence_Update :: struct { status: Presence_Status, client_id: string, name: string, count: int } // ephemeral

Chamber_Meta :: struct { name: string, grid_period: f64 }  // mutable via meta ops
Peer         :: struct { client_id, name: string }

Chamber :: struct {           // aggregate root, authoritative at runtime
    id:      string,
    meta:    Chamber_Meta,           // name + grid_period; meta-op target
    storage: Storage_Port,           // core-owned procs; no SQL types here
    objects: map[string]Object,      // projection of the op log; event loop only
    subs:    [dynamic]Subscriber,    // core-owned callback handles
    clients: map[string]Client_Info, // ephemeral presence
}
```
Coordinates: float world units. The grid is square; its period is chamber
meta (`grid_period`, default 10 units), changeable on the fly via a meta
op - rendering/snapping concern only, never moves objects. "1 square = 5
ft" is a display annotation. Canvas unbounded; origin wherever. Chambers unload after
an idle timeout and reload on demand; deletion is out-of-band in v1 (delete
`./data/chambers/{id}/`).

### Rooms: doors & containment
Normative behavior lives in the spec; this section is the gist + pointers.
- **Doors are room features, not objects** (`props.doors`) - normative:
  [OBJ-12], [ROOM-10..14]. Stateless, no kinds, per-room numbers
  ("door #3"), auto-spread `t`, whole-array LWW edits - accepted
  granularity at ~5 good-faith users.
- **Containment** - normative: [ROOM-1..8], [OPS-10a..b]. Flat hierarchy;
  drop-parent = smallest containing room (tie: topmost z); atomic
  {parent,x,y} reparent patches; server-side unparent in the delete tx,
  sent to clients as `effects`; shrink-stranding accepted; children render
  immediately above their room. Containment rules live only in the client.
- v1 constraints: rooms don't rotate ([OBJ-5b]) - keeps containment math
  pure translation; a flip/variant field is the cheap escape hatch if a GM
  feels it. Only rooms are containers; room delete unparents, never
  cascades.
- Corridor anchoring: RESOLVED, in v1 - normative: spec §CORR. Gist:
  Free/Attached points, projection stores references, resolution is a pure
  read-time function (room moves cost zero corridor ops); room delete
  converts Attached->Free at last resolved position in the delete tx.

### Storage mapping (derived from the types)
The server secret lives in `<data_dir>/server.secret`. There is no global
chamber index: a chamber exists if its directory exists ([PER-1]), and the
[MEM-1f] count comes from scanning at boot, plus creations since.

Per-chamber `chamber.db`:
- `meta(key, value)` = chamber meta (name, grid_period, obol_hash, salt); name
  and grid_period are updated by meta ops.
- `ops` = serialized `Op_Applied` rows: `seq INTEGER PRIMARY KEY` (the
  broadcast seq, assigned by the core), `op_id`, `client_id`, `type`,
  `payload` (JSON of the op), `ts`. No uniqueness constraint: the core alone
  deduplicates ops (ADR 0009). The dedupe check is an in-memory record of each
  client's last 16 applied ops from the last 2 minutes, rebuilt at load from
  the rows whose `ts` falls in that window, so retried POSTs return the
  original seq (ADR 0015).
- `objects` = flattened `Object` projection: one column per field (`parent`
  included, empty = world), `props` stored as JSON of the union payload.
- `PRAGMA user_version` tracks the model version; bump it when an Odin type
  changes. v1 migration policy: none - dev databases are disposable, recreate.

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
- Full-state resync (not ops-tail) means the op log serves idempotency and
  audit only, so v1 truncates it at checkpoints: `DELETE FROM ops WHERE seq <= (SELECT
  MAX(seq) FROM ops) - 100_000`. The core assigns `seq`, so it stays
  monotonic, and clients never see it - resync is full-state. Trade: the log can no
  longer rebuild the projection from scratch - fine, the projection is
  written in the same tx as each op and v1 dbs are disposable anyway.
  Truncation does not touch the `(client_id, op_id)` dedupe window, which
  covers only each client's last 16 ops from the last 2 minutes ([OPS-8]).

Outer rail: `MemoryMax=1G` in the systemd unit. Worst case with every quota
hit: 64 x (5 MB objects + 0.25 MB SQLite + slack) ~ 400 MB; realistic
self-host is tens of MB.

## Milestones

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
      is about 465. Only the M0 spike still builds on odin-http
      (`make spike` fetches it).
- [x] Uploads to one chamber take turns in `store.write_image`, so racing
      uploads cannot together exceed the image quota.
- [x] Chunked request bodies are accepted (ADR 0022): `chunked` only, with
      bounded size lines and trailers, and 400 for malformed framing or a
      length beside the coding.

### M3 - Canvas client
Rendering, tools, containment, corridors, doors, notices.
- **Selector:** `ui and not undo`
- **Gate:** two browsers see each other's edits <200ms.
- [ ] [UI-10c] (copy the obol) is a `ui` scenario, so it falls under this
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
Make mapping faster and more abstract: corridors behave like diagram
connectors between doors, doors go anywhere on a wall and carry labels, rooms
show their labels, and color and style are quick to reuse. Placing objects
stops producing strays. Designed after M3 and implemented after M3b.
- **Selector:** `mapping` (every new scenario carries `@mapping`).
- [ ] First task: spec IDs and scenarios for the items below, approved by the
      user (protected files), then step definitions.
- [ ] Corridors as connectors. Corridor props gain `route`:
      `straight | elbow | manual`. `straight` and `elbow` hold exactly the two
      ends; `manual` keeps today's hand-placed middle points; other point
      counts are `invalid_corridor`. The elbow path is client-only and never
      stored: each end leaves along its wall's outward normal, snapped to the
      nearest axis, for one grid period, and the stubs join as an L or a Z; a
      Free end takes the dominant axis toward the other end. Dragging from
      one point to another with the corridor tool creates an `elbow`
      connector, and click-to-Esc still draws `manual` ([UI-3]). A route
      picker in the popover switches styles; leaving `manual` drops the
      middle points.
- [ ] Corridor ends attach to doors. A new Attached form `{room, door: n}`
      sits beside `{room, side, t}`; `n` already identifies a door stably.
      On drop, a door within snap distance wins over a wall. Removing a door
      converts the ends attached to it into wall attachments at the door's
      last `side` and `t`, sent as `effects` on the room's `update` (today
      only `delete` carries effects). An unknown door is rejected with
      `unknown_attachment_door`. On room delete, door attachments become Free
      like wall ones ([CORR-4]).
- [ ] Free door placement. A door lands at the clicked `t`, which snaps along
      walls that run along an axis when snapping is on. The [ROOM-12] spread
      is withdrawn. Dragging a door follows the nearest wall, across corners
      too ([ROOM-12b]). Ellipse doors sit at any angle: `t` is the clockwise
      angle fraction from N and `side` the nearest compass point. Any number
      of doors fit; [ROOM-10d] and [ROOM-13] are rewritten, [OPS-10e] is
      withdrawn, and `wall.odin` and `model.js` change together ([ARCH-8]).
      Needs shape outlines drawn first (the parked shapes-and-labels defect,
      fixed in M3b).
- [ ] Easier door placing. The door tool works on any room without selecting
      it first. A ghost door previews the nearest wall point of the room under
      the pointer, or of any wall within 16 px. A click adds the door; a
      click on an existing door still removes it ([UI-6b]).
- [ ] Door labels. A door gains an optional `label` (absent = `""`) and shows
      `label || n`. Double-clicking a door with the select tool edits the
      label inline, through the note-editor widget, as one `update`.
- [ ] Telling doors apart. Two doors in different rooms clash when they show
      the same text and stand within 4 grid periods of each other, in world
      units so every client agrees. A clashing door is drawn as
      `<full room label>·<text>`; a room without a label gives no prefix.
      This is decided only at render time and nothing is stored;
      `renderList` doors expose the drawn text ([UI-13]).
- [ ] Room label editing. Double-clicking a room with the select tool edits
      its label inline; the popover field stays. Drawing the label on the
      canvas comes from M3b's fix of the parked shapes-and-labels defect.
- [ ] Color history. Each chamber keeps the last 16 distinct committed colors
      in this browser's `localStorage`, keyed by chamber id; a committed
      color moves to the front. A swatch row under every color input applies
      a color in one click.
- [ ] Paintbrush tool ([UI-1]). The first click picks up the source object's
      style; each later click applies it, one `update` per object; Esc or
      another tool drops it. Style is color and shape for rooms and shapes,
      color and size for notes, and width and route for corridors. Only the
      fields both kinds share apply, so a click on an object that shares none
      does nothing.
- [ ] Fewer accidental placements. Tools stay active after placing. Each new
      object becomes the only selection when its `add` event arrives (a note
      still opens for editing). Clicks that create nothing new select
      instead: with the room or shape tool, a plain click without a drag on
      any object; with the note tool, a click on a note (a click inside a
      room still places a note there); with the corridor tool, a click on a
      corridor when none is being drawn (clicks on rooms, walls and doors
      still place and attach points). Shift-click extends the selection
      ([UI-7]). Worth doing first: it is the most frequent annoyance.
- [ ] Size readout. While a room or shape is drawn with its tool or resized
      with its handles, the client shows its current size next to it as
      `<w> × <h>` in world units (the user chose world units, not grid
      squares), snapped when snapping is on and rounded to whole units. It
      disappears when the gesture ends and is client-only ([UI-25]).
- Spec IDs affected (spec v0.20):
  - New: door label [OBJ-12b]; ellipse side [ROOM-10e]; free placement and
    snapping [ROOM-12c], [ROOM-12d]; door snapping and its priority
    [CORR-7], [CORR-7b]; door-removal effects [CORR-8], [CORR-8b]; route
    styles [OPS-10u], [UI-16], [UI-16b], [UI-17], [UI-17b], [UI-17c],
    [UI-17d], [UI-18], [UI-18b]; unknown door [OPS-10v]; door hover
    preview [UI-6c]; door and room label editing [UI-19], [UI-20]; telling
    doors apart [UI-21], [UI-21b]; color history [UI-22], [UI-22b],
    [UI-22c]; the paintbrush [UI-23], [UI-23b], [UI-23c]; placement
    selecting [UI-24], [UI-24b], [UI-24c], [UI-24d], [UI-24e], [UI-24f];
    size readout [UI-25], [UI-25b], [UI-25c], [UI-25d].
  - Rewritten: [OBJ-11], [OBJ-12], [ROOM-10d], [ROOM-11c], [ROOM-12b],
    [ROOM-13], [UI-1], [UI-6], [UI-13]; also [SYNC-3] (effects on an
    `update`) and [API-4] (codes).
  - Withdrawn with a tombstone: [ROOM-12], [OPS-10e].
- ADRs, `Proposed` when the milestone starts: door-attached corridor ends
  with effects on `update` (0027); ellipse doors addressed by angle (0028);
  corridor routes (0029).

### M4 - Undo and playtest polish
- **Selector:** `undo`, then the full suite.
- [ ] README: build, run, Caddy snippet, backup procedure.
- [ ] Make the network-failure path testable: an op or upload that never reaches the server shows the disconnected banner and resyncs, with no refusal notice (UI-11). Prefer a test proxy the steps can manipulate to induce real network failures over a fetch hook in the page; then add the scenario.

### M5 - Look & feel (not BDD-driven)
The visual identity from `spec/vtt-visual-design.md`, following mock variant
A (`spec/design/mocks/mock-a-*.html`). Token-driven and CSS-mostly; no canvas
rendering changes and no new scenarios. Phase A touches files disjoint from
M3/M4 and may run any time; Phase B waits for M3's chrome.
- **Selector:** the full suite. `make gate MILESTONE=M5` guards each commit
  against regressions; `FINAL=1` needs M4 done. Design is verified by review,
  not by scenarios, so `/milestone` does not drive this one.
- [ ] Groundwork: `static_asset` serves `look.css` (`text/css`), woff2
      (`font/woff2`) and WebP (`image/webp`) from `src/web/static/`;
      `tools/shots.py` screenshots the surfaces into `spec/design/shots/`.
- [ ] Phase A, threshold pages: `look.css` with the token block, grain,
      vignette and double-rule motif; Pirata One and IM Fell English embedded
      as woff2. Landing and join restyled to mock A with the verbatim copy
      and DOM contract; capitalized labels and "Thy name"; no chamber-name
      placeholder; `landing.js` hides both forms on the obol reveal; page
      object locators in `tests/steps/chamber.py` follow the new names.
      Includes the review decisions: `--wound` error text, split wordmark,
      wide hero band, top-aligned panels, and the obol reveal with its own
      box and Copy button.
- [ ] Canvas background `--void` and a grid in `--ash` at low alpha, read
      from CSS custom properties, drawn at the chamber's `grid_period`.
      Moved from M3: on void, objects drawn for the light board lose their
      outlines and door labels, so this lands with object contrast.
- [ ] Phase B, board chrome (after M3): header, tool rail, popover, banner,
      indicator and notices adopt the palette and motif through class hooks
      and `look.css` only; no DOM restructuring, accessible names unchanged.
      Tool icons, a void disconnected banner, lining figures in inputs,
      themed native controls.
- [ ] Phase C, decoration: an optimized WebP derivative of the vanitas
      (`spec/design/605544slsdl.jpg`) as the hero on landing and join, a
      favicon cropped from it, and a root `NOTICE` with its confirmed
      attribution and source URL. Pages read fine with images disabled.
- **Gate:** human screenshot review of landing (initial, error, reveal),
  join (initial, error), and board, desktop plus one narrow width.
- **Gate: run a real game session with players.** Then v1.

## Rough total: ~2-3 weeks part-time.

## Risks (retired early where possible)

| Risk                                    | Mitigation                                  |
|-----------------------------------------|---------------------------------------------|
| odin-http buffers/breaks SSE            | M0 spike; hand-rolled `core:net` fallback   |
| Vanilla JS sprawls                      | Hard 3-module discipline from day one       |
| Scope creep                             | Exactly 5 object kinds; cut line below      |
| SSE buffered by a proxy in deploy path  | Test real deploy path in M0, not at launch  |
| SQLite binding immaturity / build pain  | M0 spike; static amalgamation keeps one binary |

## v1 cut line (explicitly NOT building)

See the non-goals list in the spec. Fast-follow candidates: live drag,
live cursors, a way to recover a lost obol.
