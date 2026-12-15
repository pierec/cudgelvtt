# VTT v1 Specification

Working title: **cudgelvtt** ("cudgel" as a crude, yet effective tool).

Status: v0.138.
Sections carry stable codes (`§ROOM`); normative statements carry stable IDs prefixed by their section code (`[ROOM-3]`).
MUST / SHOULD / MAY follow RFC-2119.
Interface technologies (HTTP, SSE, JSON) are normative; everything else is behavior.

**Authority.** This document states intent and owns the ID registry; the Gherkin suite in `tests/features/` is the executable definition of behavior.
Where a scenario and this document disagree, the scenario decides what the product does, and the disagreement is a defect to be fixed in whichever artifact is wrong.

## Format conventions

- One statement per physical line. Long lines are expected; a one-word change produces a one-line diff.
- One testable statement per ID. A split keeps the parent's number for its first claim (`[ROOM-3]`) and adds letters (`[ROOM-3b]`); new statements take the next free number.
- From v0.7 on, IDs are immutable: never renumber, never reuse. A withdrawn statement stays as a tombstone line (`[X-n] (tombstone) withdrawn: <reason>`).
- An umbrella ID may carry tabulated contract that fails as a unit (field sets, route table, config keys).
- Statements of absence ("v1 has no X") live in the non-goals list and carry no ID. Informative content is marked `*(informative)*` and never carries RFC-2119 keywords.
- The decision log, in `./vtt-decisions.md`, records version-level history; tombstones record statement-level lifecycle.

Lingo: a **chamber** is one shared set of objects, meta and members, which each seat shows as a **board**. An **obol** is the server-generated join token for a chamber: the coin you pay the ferryman.

---

## GOAL — Goals & non-goals

*(informative — this section describes intent and has no testable statements)*

Goals:

- A collaborative whiteboard for improvisational / sandbox / theatre-of-the-mind RPG play. The GM lays down dungeon rooms, POIs, lines, notes and images live, in front of the players. Closer to Miro than to Foundry/Forge.
- Fuss-free joining: the obol alone, no accounts, no registration. A name is picked on the board, not at the door.
- Trivial self-hosting: one deployable unit, embedded storage, small footprint on a modest VPS.
- About 5 good-faith collaborators. No permissions, no roles: anyone in a chamber can do anything to it.
- Zero-config runnable; configuration only to override defaults.

Non-goals for v1 (the explicit cut line):

- Fog of war, tokens/initiative, dice, embedded spreadsheet, asset manager, multi-chamber lobby browser.
- Full mobile/touch support: two-finger panning and pinch zoom, double-tap gestures, phone-width layout and bespoke touch-only controls; ordinary on-screen controls that work with both mouse and touch are in scope. A single-finger touch on the canvas acts as a left press ([UI-76]) at the window widths [UI-63] covers.
- Live cursors, drag-ghosts, and live updates while another member is dragging. Others see a move when it is dropped.
- Accounts, permissions, per-member activity indication, authorship attribution.
- Obol display after creation, obol recovery, obol rotation. A lost obol means no new member can join that chamber.
- Chamber deletion in the app (the operator removes the chamber's data directory). Admin API (administration is config file + filesystem).
- In-app TLS (a reverse proxy handles it). Op rate limiting (a reverse proxy handles it); without it, a member who sends changes faster than another member's connection takes them can get that member disconnected ([SYNC-9]).
- Per-address connection and request limits, and a cap on event streams across all chambers (a reverse proxy handles them). The server limits only how long one request may take to arrive and one response to leave ([MEM-5] to [MEM-5f]).
- POI open/closed state. Room nesting, frames inside frames, frame fills. Room, line or POI rotation. Line arrowheads. Shape flip/variant fields.
- Undo of `meta` ops. Undo history that survives a page reload.
- A paintbrush tool or style-copy control in the board UI; members edit each object's properties individually.
- Unit conversion and unit lists: a scale names what a square or a hex step is worth in a unit members type ([SCALE-1]); nothing converts between units, and nothing on the board resizes for a scale.
- Counting squares or hexes along a path: the ruler measures a straight line, even on a hex ([SCALE-11]).
- Stretching an image out of its aspect ratio; the server still accepts any positive image size ([OPS-10n]).
- Client addresses in the server log; a reverse proxy logs them.
- Resizing an image placeholder before its add op is issued; it can be moved, labelled, reordered and deleted ([UI-5e], [UI-5h], [UI-5l], [UI-99g]).
- Copying, duplicating or undoing an image add before its add op is issued, and undoing its cancel; the member drops or pastes the image again ([UI-5h], [UI-5m], [UI-5n], [UNDO-21]).
- Adding several images from one drop or paste; only the first the board takes is added ([UI-5p]).
- Beckoning several objects or an area at once, a beckon sound, beckon text, or a beckon history.
- Cross-origin browser clients: the server grants no CORS, and refuses writes from pages on other origins, sibling subdomains and other ports of its host included ([API-14]). Reads such as the event stream are not checked, so such a page can still show a visiting member as present.

---

## TERM — Terminology

*(informative — definitions, no testable statements)*

| Term       | Meaning                                                           |
|------------|-------------------------------------------------------------------|
| chamber (server) | One shared set of objects, meta and members; the aggregate root of all state |
| chamber (client) | One seat's hold on a chamber: its copy of the committed state, the board it shows, its selection and what its member is doing |
| board | The chamber as one seat shows it: its committed objects with this seat's pending changes over them, laid out at the seat's view |
| obol       | Server-generated token granting entry to one chamber; names it    |
| danake     | Operator-set token that opens a new chamber when chamber creation is gated ([CONF-8]); a sibling of the obol, the coin paid to the ferryman to open a chamber |
| object     | Anything placed in a chamber (room, hex, frame, line, image, note, POI) |
| room       | Container object, outlined by a preset shape or a drawn polygon   |
| hex        | A regular six-sided container object, flat-top or pointy-top |
| frame      | Labelled border that groups rooms, hexes and objects; rooms and hexes keep their own children |
| container  | A room, hex or frame: an object that others may name as their parent |
| POI        | Point of interest: a labelled mark, such as a door, statue or altar, drawn as a point, a rect, an ellipse or a polygon |
| icon       | A symbol drawn on a POI, one of a fixed set ([OBJ-15c])           |
| line       | Two-ended connector whose ends are free or attached to objects    |
| op         | Client → server change request                                    |
| event      | Server → client message (snapshot, op, presence, beckon)          |
| effects    | Server-computed patches to other objects, carried on an op event  |
| projection | Current chamber state, updated with every applied op              |
| presence   | Ephemeral set of connected members; never persisted               |
| seq        | Server-assigned monotonic sequence number of an applied op        |
| client     | One join: a `client_id` issued at join and kept by its cookie     |
| seat | One member's place at a chamber in one browser tab, from loading the page to leaving it: its event stream, undo history, selection and tools; a member may hold several |
| selection  | The objects one seat has selected; never sent or stored           |
| batch      | One op carrying several `add`, `update` and `delete` ops that apply together |
| revert | An op that puts back what one earlier op changed, as it was just before that op; undo and redo send it |
| revert record | What the server keeps of an applied op so it can be reverted: each object the op changed, as it was just before |
| outbox     | The client mechanism holding this seat's issued ops until they settle: one in-flight op, the ops waiting behind it, and the rules that settle, resend and discard them |
| image placeholder | A client-only preview of an image add from its drop or Ctrl+V until the add is echoed or refused; it carries the id the add will use, and the add's box once the image's size is read, before which it may show as a drop-point marker |
| drop-point marker | An image placeholder whose image size is not yet read, drawn as a small square of fixed screen size at the point the image was dropped or pasted at; it guesses no size |
| signal | A member's ephemeral input relayed to the other members: never sequenced, stored, retried or undone; a beckon is one |
| beckon | One member's signal calling the other members' attention to one object or world point |
| ruler | A seat-local straight-line measurement between two board points; it is not a chamber object |
| scale | What one square or one hex step is worth in an in-game unit (`5 ft`, `6 mi`), set for the chamber and optionally by a frame; it changes only the numbers shown |

---

## ARCH — Application architecture

ARCH statements are structural. They are verified by `make check-arch` and review, not by scenarios.

```
Web adapter ──calls──▶ Chamber core ◀──implements── Storage adapter
(HTTP, SSR, SSE,       (transport-                  (one concrete
 JSON, cookies)         agnostic)                    implementation)
```

*(informative — the diagram)*

- [ARCH-1] Adapters depend on the core; the core imports neither adapter. Nothing in the core references HTTP, SSE, JSON, cookies, files, pages, or SQL.
- [ARCH-2] The core exposes the behavioral surface of this document as plain operations and event streams over domain types.
- [ARCH-3] The core operation set is: `create_chamber(name?) → {id, obol}`; `authenticate(id, obol) → ok?`; `submit_op(client, op) → {seq?} | rejection`; `signal(client, signal) → sent | rejection`, where a signal is one of the signal kinds (only beckon today); `subscribe(client) → snapshot + ordered event stream`; `unsubscribe(client)`; `store_image(bytes) → {file, dims}`; `load_image(file) → {format, size, reader}`, read in chunks so an image is never held whole in memory; `residency_stats() → {chambers loaded, estimated loaded bytes}`; plus chamber load/unload and eviction. The core counts no metrics: each adapter counts what it observes.
- [ARCH-4] Events originate in the core; adapters render them onto a wire.
- [ARCH-5] The web adapter contains no domain rules: routing, session cookies, JSON mapping, SSE framing and keepalives, server-rendered pages, and dropping slow consumers only.
- [ARCH-6] Persistence is a port: a small struct of procedures owned by the core, implemented by the storage adapter, and wired in `main`. One production implementation exists; a test double MAY exist.
- [ARCH-6b] Storage concepts (files, pages, SQL) MUST NOT appear in the core or the web adapter, including in the fields of domain types.
- [ARCH-7] The domain model is canonical; wire JSON is a derived mapping defined at the adapter boundary.
- [ARCH-8] (tombstone) withdrawn: the server holds no wall or outline geometry, so nothing needs a second implementation ([ARCH-10]).
- [ARCH-10] Outline geometry ([ROOM-10b], [ROOM-10f]), containment rules ([ROOM-2], [ROOM-2b], [ROOM-3b], [ROOM-3c], [FRAME-2], [FRAME-3], [FRAME-3b]) and line paths exist only in the client; the server's parent rules ([OPS-14], [OPS-15]) and a frame delete's release ([FRAME-7]) read kinds and parents only; the server checks hex proportions ([OBJ-19b]), not outline or lattice geometry ([HEX-1], [HEX-6]).
- [ARCH-9] Config values, the clock, and id/random generation are supplied to the core from outside.
- [ARCH-11] The client names its seat's issued, unsettled ops and the rules that settle, resend and discard them after §TERM's *outbox*; the posted op is its in-flight part and the ops not yet posted are described as unposted.
- [ARCH-12] The existing note light-markup parser moves unchanged into the client's framework-free domain, where note layout, label layout and plain-label readers share it ([UI-93], [UI-93c]); no label-specific parser is added. Font, measurement, wrapping and placement stay in note and label layout.
- [ARCH-13] The quotas the core enforces ([MEM-1a], [MEM-1c], [MEM-1e], [MEM-1f], [MEM-1h], [MEM-1l], [MEM-1p]) and the byte estimate that [MEM-1i], [MEM-1m] and [MEM-4] read are decided in one core module; op handling, subscription, chamber creation, image storage and the adapters ask it and hold no such limit of their own. Two limits stay outside it: the web adapter stops reading a request body past [MEM-1b] or [MEM-1c], and storage checks [MEM-1d] where image sizes are kept.
- [ARCH-14] The web adapter renders each event once and shares the rendered frame among the subscribers it reaches; no subscriber renders or copies an event on its own. An op's event is rendered before the core commits the op, whether or not anyone is subscribed, and the core judges [SYNC-9c] by the size of that rendering.
- [ARCH-15] Revert records are core state kept beside the chamber's objects; the persistence port never carries them ([ARCH-6], [MEM-1n]).
- [ARCH-16] The existing board ticker owns every canvas animation wake for op effects, beckons, animated images and pulsing drop-point markers. A paint reports `{ immediate: boolean; nextAt?: number }`; finite op effects, beckons and a pulsing drop-point marker request immediate RAF continuation, image playback supplies the earliest frame deadline, and one shared timeout wakes the same RAF loop.
- [ARCH-16b] On a board paint, animated images advance before drawing and reconcile their live and visible files after drawing. Image playback requests source-frame deadlines, not a 60 Hz repaint loop.
- [ARCH-16c] Each board has one FIFO GIF decode queue, with one decode in flight across the board and at most one queued or in-flight decode per canonical GIF file; stale queued work is canceled when the file's last visible object leaves, its last live object is deleted or replaced, or the board is unmounted.
- [ARCH-16d] During an unfinished visible run, each canonical GIF file retains at most its current `VideoFrame`, one prefetched next `VideoFrame` and one `ImageDecoder`; loops redecode source frames instead of retaining a full loop of RGBA frames.
- [ARCH-16f] Many-GIF cadence is best effort, and independent image deadlines can each cause a full-board paint. This architecture has no visible-animation cap, dirty-rectangle renderer or numerical cadence or latency gate.
- [ARCH-16e] Only an image's canonical `.gif` file name makes it a candidate for explicit decoding. Its byte fetch starts only after the ordinary static image has loaded, and the bytes must still pass `GIF87a` or `GIF89a` magic verification before reaching `ImageDecoder`; other image files cause no explicit decoder fetch.
- [ARCH-17] The storage adapter never takes a chamber's lock or calls into the core: when storage asks for a chamber's full state ([PER-2c]), the core copies it while holding that chamber and not the registry of loaded chambers, and hands it over through the persistence port ([ARCH-6]), as it hands ops.

---

## CHAM — Chamber lifecycle & sessions

- [CHAM-1] In the `free` creation mode ([CONF-8]), anyone who can reach the server MAY create a chamber via `POST /chambers` without credentials.
- [CHAM-1b] The chamber name is optional at creation and defaults to "Untitled chamber".
- [CHAM-1c] A chamber name MUST be 1 to 120 characters after trimming; otherwise the request is rejected with `invalid_name`.
- [CHAM-1d] (tombstone) withdrawn: which events the server logs, and their names, levels and fields, live in the code and its unit tests, not in the spec (ADR 0043).
- [CHAM-1e] In the `danake` creation mode, `POST /chambers` creates a chamber only when its `danake` matches `creation.danake`; a missing or wrong danake is rejected with `invalid_danake`, and no chamber is created.
- [CHAM-1f] Danake comparison ignores case, hyphens and whitespace, so a danake read aloud or regrouped still opens a chamber.
- [CHAM-1g] In the `free` creation mode, a string `danake` in `POST /chambers` is ignored, and the chamber is created.
- [CHAM-1h] A `danake` in `POST /chambers` that is present but not a string is rejected with `invalid_payload` in every creation mode.
- [CHAM-1i] Neither `creation.danake` nor a submitted danake MUST appear in the server log at any level.
- [CHAM-1j] `creation.danake` MUST NOT appear in the data directory or in any response.
- [CHAM-1k] A chamber name that holds, after trimming, a control character U+0000 to U+001F or U+007F to U+009F, or a line or paragraph separator U+2028 or U+2029, is rejected with `invalid_name`.
- [CHAM-2] Chamber ids are server-generated 8-character codes from the alphabet `23456789ABCDEFGHJKMNPQRSTUVWXYZ`. The share URL is `/c/{id}`.
- [CHAM-2b] `GET /c/{id}`, `GET /c/{id}/join`, or `GET /c/{id}/reveal` with a non-canonical case MUST respond 308 redirecting to the same route with the canonical uppercase id, so a code read aloud and typed in lowercase works.
- [CHAM-2c] (tombstone) withdrawn: joining no longer names the chamber in its path; the obol carries the id ([CHAM-3]) and the cookie path is canonical per [CHAM-4b].
- [CHAM-3] The obol is the chamber id, a hyphen, and a secret generated at chamber creation from a cryptographic random source as 9 characters of the same alphabet (`7K3Q9Z2W-QF4M8XR2T`).
- [CHAM-3b] The obol's secret is persisted only as a salted hash; its readable form MUST NOT appear anywhere in the data directory.
- [CHAM-3c] The readable obol is returned exactly once, in the `POST /chambers` response; no other response ever contains it.
- [CHAM-3e] Obol comparison is case-insensitive.
- [CHAM-3f] Hyphens and whitespace in a submitted obol are ignored, so an obol read aloud or regrouped still opens its chamber.
- [CHAM-3g] Neither a chamber's readable obol nor a submitted obol, nor the secret part of either, MUST appear in the server log at any level.
- [CHAM-4] Joining requires only the obol, via `POST /join`. An obol that is malformed, names no chamber, or carries a wrong secret is rejected with `invalid_obol`.
- [CHAM-4b] On join success the server issues a signed session cookie that is `HttpOnly`, `SameSite=Lax`, path-scoped to `/c/{canonical id}`, with `Max-Age` equal to `session_ttl_seconds`, and `Secure` when `public_base_url` starts with `https://`.
- [CHAM-4c] Each successful join mints a new `client_id`; the cookie carries that `client_id` and the display name.
- [CHAM-4d] `GET /c/{id}` with a valid session MUST re-issue the cookie with a fresh expiry.
- [CHAM-4e] A display name MUST be 1 to 40 characters after trimming; otherwise the rename is rejected with `invalid_display_name`.
- [CHAM-4f] A join gives the member a lost-soul display name: `Lost soul #` followed by 4 random characters from the [CHAM-2] alphabet (`Lost soul #K7QM`), drawn again while a connected member of the chamber holds it.
- [CHAM-4g] A member changes their display name via `POST /c/{id}/name`; the server re-issues the session cookie, with the same `client_id` and attributes, carrying the new name.
- [CHAM-4h] `POST /c/{id}/join` joins like `POST /join` ([CHAM-4]), but only into the chamber named in its path: an obol for any other chamber is rejected with `invalid_obol`, and no session is issued. The join form on the chamber join page (`GET /c/{id}/join`) uses it.
- [CHAM-4i] (tombstone) withdrawn: which events the server logs, and their names, levels and fields, live in the code and its unit tests, not in the spec (ADR 0043).
- [CHAM-4j] (tombstone) withdrawn: which events the server logs, and their names, levels and fields, live in the code and its unit tests, not in the spec (ADR 0043).
- [CHAM-4k] (tombstone) withdrawn: which events the server logs, and their names, levels and fields, live in the code and its unit tests, not in the spec (ADR 0043).
- [CHAM-4l] The value of a session cookie MUST NOT appear in the server log at any level.
- [CHAM-4m] (tombstone) withdrawn: which events the server logs, and their names, levels and fields, live in the code and its unit tests, not in the spec (ADR 0043).
- [CHAM-4n] A response to a request without a valid session cookie sets no cookie, unless it is a successful join ([CHAM-4], [CHAM-4h]).
- [CHAM-4o] The only cookie any response sets is the session cookie of [CHAM-4b].
- [CHAM-4p] A display name that holds, after trimming, a control character U+0000 to U+001F or U+007F to U+009F, or a line or paragraph separator U+2028 or U+2029, is rejected with `invalid_display_name`.
- [CHAM-5] (tombstone) withdrawn: display names are unique among connected members ([CHAM-5b]).
- [CHAM-5b] No two connected members of a chamber share a display name; names compare ignoring case.
- [CHAM-5c] A rename to a name that another connected member holds is rejected with `name_taken`; a member may change the case of their own name.
- [CHAM-5d] A member connecting under a name that another connected member holds is connected under a fresh lost-soul name ([CHAM-4f]), and the event stream's response re-issues the session cookie with it.
- [CHAM-6] A missing, expired, tampered, or other-chamber cookie yields 401 `invalid_session` on the `events`, `ops`, `signals`, `img`, and `name` routes.
- [CHAM-6b] On 401 the client MUST present a rejoin overlay and keep the last known board visible behind it.
- [CHAM-6c] Every `/c/{id}` route naming a chamber that does not exist responds 404 `unknown_chamber`.
- [CHAM-7] The chamber name is editable by any member at any time, via a `meta` op ([OPS-7]).

## PRES — Presence

- [PRES-1] Presence is ephemeral: held in memory only, and empty after a server restart.
- [PRES-2] The top bar shows the count of connected members.
- [PRES-2b] Clicking the count opens the roster: the display names of the connected members.
- [PRES-2c] Clicking the count again, or pressing Esc outside text entry and modal dialogs, closes the roster.
- [PRES-2d] Esc that closes the roster does nothing else: the polygon being drawn ([UI-27d]), a ruler measurement ([UI-98g]), a pending note-focus request and the selection ([UI-97]) stay as they were.
- [PRES-2e] Esc in a text field or a modal dialog leaves the roster open.
- [PRES-3] A client's first connection broadcasts a `join` presence event and its last connection's end broadcasts a `leave` presence event, to all other connections.
- [PRES-3b] (tombstone) withdrawn: which events the server logs, and their names, levels and fields, live in the code and its unit tests, not in the spec (ADR 0043).
- [PRES-3c] (tombstone) withdrawn: which events the server logs, and their names, levels and fields, live in the code and its unit tests, not in the spec (ADR 0043).
- [PRES-5] A client with several simultaneous connections appears once in `peers` and counts once in `count`.
- [PRES-6] A connection reset by the peer produces its `leave` within two keepalive intervals.
- [PRES-7] A display name change broadcasts a `rename` presence event, carrying the new name, to every connection of the chamber, including the renaming member's own.
- [PRES-7b] After a display name change, `peers` in later snapshots carry the new name.
- [PRES-8] When another member joins, the board shows a transient presence notice naming them, its message picked at random from a built-in list of join messages.
- [PRES-8b] When another member leaves, the board shows a transient presence notice naming them, its message picked at random from a built-in list of leave messages.
- [PRES-8c] When another member changes their display name, the board shows a transient presence notice naming both the old and the new name, its message picked at random from a built-in list of rename messages.
- [PRES-8d] A member's own rename shows them no presence notice.
- [PRES-8e] Members already connected when a seat receives a snapshot, on entry or on resync, are not announced.

---

## SKULL — The shared skull

*(informative — the skull is a small hand-drawn SVG relic in the board header. Only its lit state changes the chamber; its look is reviewed through screenshots, not scenarios. A chamber or snapshot without `skull` reads as off, and the store UPSERTs the key on the next meta change; see ADR 0048. That storage compatibility is covered by Odin and Vitest unit tests, not by black-box scenarios.)*

- [SKULL-1] A chamber's shared meta carries a boolean `skull`, default `false` in a new chamber.
- [SKULL-2] Any member MAY toggle the skull with a `meta` op whose patch lists only `skull`; it is applied, broadcast and persisted like other chamber meta ([OPS-7]).
- [SKULL-3] A skull toggle is not an object op and never enters undo or redo history ([UNDO-12]).
- [SKULL-4] The board header shows one button named `skull` immediately to the right of the roster count.
- [SKULL-5] The skull button's `aria-pressed` reflects the chamber's shared skull state.
- [SKULL-6] Activating the skull button submits one `meta` op holding the opposite boolean.
- [SKULL-7] The skull button changes its pressed state only when the applied op event arrives, including for the acting member ([SYNC-7]).
- [SKULL-8] Every member's skull button reflects the same shared state from op events.
- [SKULL-9] A later snapshot, including after a reload, carries the persisted skull state.
- [SKULL-10] Every applied skull toggle shows one transient notice in the existing playful notice stream, its phrase picked at random from a built-in list and naming the member who acted ([PRES-8]).
- [SKULL-11] The acting member sees the skull notice for their own toggle.
- [SKULL-12] Each client picks its own phrase; no phrase text appears in the op event.
- [SKULL-13] Successive skull toggles are not coalesced: each applied op produces its own notice.
- [SKULL-14] An applied skull toggle whose `client_id` has no peer in the event's roster shows no skull notice and plays no skull sound.
- [SKULL-15] An applied skull toggle plays one sound in each client that shows its notice, picked at random from a built-in bank of five clips.
- [SKULL-16] Each client picks its own clip; no clip name or sound identifier appears in the op event.
- [SKULL-17] While a client is playing a skull sound, a later applied toggle still shows its notice but plays no sound.
- [SKULL-18] A dropped skull sound is never queued: its clip does not play after the current clip ends.
- [SKULL-19] A client stops treating a skull sound as playing when that clip ends or fails, so a later toggle may play a sound.
- [SKULL-20] A seat requests a skull clip from the server on the first applied toggle that picks that clip.
- [SKULL-21] While a skull clip's browser copy is fresh, neither a later toggle nor a page reload requests that clip from the server.

## BECKON — Beckon

*(informative — a beckon is one member's short call for the other members' attention to one object or one point on the board. Each lit target is drawn with the changed-object halo, looped so it pulses, with no dashed wet-ink rule: an object's halo follows its drawn outline, a line's its drawn path, and a point gets a small ring. Each light pulses on its own phase. The look is reviewed through `tools/shots.py` screenshots, not scenarios; see ADR 0058.)*

- [BECKON-1] With the beckon tool, a click on an object beckons the object the select tool would hit there ([UI-68]), ignoring handles; a click on no object beckons that world point.
- [BECKON-1b] A click inside a room's drawn outline that hits no other object beckons the room.
- [BECKON-2] A beckon sends one `POST /c/{id}/signals` whose body is `{"type": "beckon", "target": <target>}`, with the target for an object `{id, x, y, w, h}`, the world bounding box of the object as the acting seat draws it, a line's drawn path included; for a point `{x, y, w, h}` with `w` and `h` 0 and no `id`.
- [BECKON-3] A beckon click leaves the acting seat's selection, view and zoom unchanged.
- [BECKON-4] After a beckon click the select tool becomes active, unless Shift was held ([UI-24j]).
- [BECKON-4b] A press with the beckon tool that becomes a drag ([UI-67d]) beckons nothing.
- [BECKON-5] The server accepts a beckon's `target` only as a JSON object with exactly the keys `x`, `y`, `w`, `h` and optionally `id`, where `x`, `y`, `w`, `h` are finite numbers, `w` and `h` are not negative, `id` is a uuid as [OPS-17] writes it, and a target without `id` has `w` and `h` 0; any other target is rejected with `invalid_payload` and broadcasts nothing. (Umbrella ID over the validation rules.)
- [BECKON-5b] The server does not check that a beckoned `id` names a live object.
- [BECKON-6] An accepted beckon broadcasts one `beckon` event `{client_id, name, target}` to every connection of every other connected member, with `name` the acting member's display name from the roster and `target` as sent.
- [BECKON-6b] No connection of the acting member receives its beckon event.
- [BECKON-6c] A beckon event carries no SSE `id` and takes no `seq`; the next applied op takes the next `seq` with no gap.
- [BECKON-7] A beckon is never persisted: it is no op, enters no undo or redo history, and no later snapshot reflects it, so a member who connects afterwards sees nothing of it.
- [BECKON-8] An accepted beckon is answered 200 `{}`.
- [BECKON-8b] A beckon from a valid session whose member has no open event stream is rejected with 409 `not_connected` and broadcasts nothing.
- [BECKON-9] A received beckon event lights its target on the board and shows one notice in the playful notice stream reading `<name> beckons to <subject>`.
- [BECKON-9b] The acting seat lights its own target at the click, without waiting for the server's answer.
- [BECKON-9c] Once the server accepts a beckon, the acting seat shows `You beckon to <subject>` in the playful notice stream, and that line cannot be activated.
- [BECKON-9d] A beckon that is refused or fails to reach the server shows the acting seat no confirmation and one transient notice, "Beckon failed.".
- [BECKON-10] A beckon's subject is `a spot` for a point; for an object it is `the <label>` with the label's one plain line as [UI-93c] says, that line as written when it starts with `the ` in any case, and `the <kind>` when the label has no such line, with kinds named `room`, `hex`, `POI`, `line`, `note` and `image` ([UI-61]).
- [BECKON-10b] Each seat composes the subject from its own board; no notice text appears in the request or the event.
- [BECKON-10c] A beckoned `id` that is not on the receiving seat's board is treated as a point at the centre of the sent box.
- [BECKON-11] Activating a received beckon's notice pans the view so the centre of the sent box lies at the centre of the canvas, leaving the zoom unchanged.
- [BECKON-11b] Activating a beckon notice dismisses that notice only; other notices and every light keep their own timers.
- [BECKON-12] A beckon's light and its notice each go 6 seconds after they appear, like the other playful notices.
- [BECKON-12b] Beckons received close together keep separate notices and separate lights.
- [BECKON-13] Beckon notices take their place in the playful notice stream in arrival order, among presence and skull notices.
- [BECKON-14] A beckon is not an edit: it is sent while edits are paused ([SYNC-15]).

## OBJ — Object model

- [OBJ-1] Every object has: `id` (a uuid the client generates, in canonical lowercase form ([OPS-17])), `kind`, `parent` (empty = world), anchor `x,y`, size `w,h`, `rot` (degrees), `z`, and kind-specific `props`. (Umbrella ID over the field set.)
- [OBJ-1c] On `add`, `parent` defaults to empty, `rot` to 0, and `z` per [OBJ-4]; every other object field and every prop of the object's kind is required.
- [OBJ-1b] The world y axis grows downward; north is up. An object's anchor is the top-left corner of its unrotated bounding box and its center is `(x + w/2, y + h/2)`.
- [OBJ-2] Coordinates are floats in abstract world units; fractional values round-trip without loss.
- [OBJ-2b] A parented object's `x,y` is relative to its parent's anchor; an object under a room or hex in a frame is two levels deep, and its world anchor adds both container anchors ([FRAME-1]).
- [OBJ-3] The square grid has a fixed period of 10 world units, a square. The square and hex guides are seat-local, not chamber meta, and no op changes their settings ([HEX-5]).
- [OBJ-3b] (tombstone) withdrawn: the square is fixed ([OBJ-3]), so there is no grid period to change.
- [OBJ-4] On `add`, a missing `z` is assigned `max(z)+1` over live objects, or 1 in an empty chamber.
- [OBJ-4b] On `add`, a supplied `z` is kept as given.
- [OBJ-4c] Within the room and hex layer, and separately within the layer above it, objects with equal `z` order by ascending `id`, identically on all clients.
- [OBJ-4d] Reordering is a `z` patch; the UI offers exactly bring-to-front (`max(z)+1`) and send-to-back (`min(z)-1`).
- [OBJ-4e] A `z` that [OBJ-4] assigns is clamped to −9007199254740991 to 9007199254740991, the range [OPS-19] allows, so a new object above an object at that limit takes the limit itself and ties by `id` ([OBJ-4c]).
- [OBJ-5] Notes and images MAY have a non-zero `rot`, clockwise on screen, around the object's center.
- [OBJ-5b] Rooms, hexes, frames, lines and POIs MUST have `rot == 0`.
- [OBJ-6] Kinds are `room`, `hex`, `frame`, `line`, `image`, `note`, `poi`.
- [OBJ-7] `room` props: `shape` (rect | ellipse | poly), `label`, fill `color`, and `points` when `shape` is `poly` ([OBJ-16]). (Umbrella ID over the prop set.)
- [OBJ-8] (tombstone) withdrawn: shapes are POIs ([OBJ-15]).
- [OBJ-9] `note` props: `text`, `color`, font `size` in CSS pixels at 100% zoom ([UI-1b]), `wrap` (boolean). (Umbrella ID over the prop set.)
- [OBJ-9b] A note's `w,h` are explicit and user-resizable.
- [OBJ-9c] A note with `wrap` on MUST wrap its text within the box: a line too long for the box breaks after the last space that fits, every other space is kept, and a word wider than the box breaks between characters.
- [OBJ-9d] Note text overflow MUST be clipped, with a visual indicator.
- [OBJ-9e] Note text is drawn in Courier Prime, a monospaced font, with every space kept apart from those [OBJ-9o] drops; a tab advances to the next multiple of 4 columns.
- [OBJ-9f] A note line that starts with `#` and a space is a level-1 heading, and one that starts with `##` and a space is a level-2 heading: it is drawn without that prefix, in bold, a level-1 heading larger than a level-2 heading and a level-2 heading larger than body text, and so are its wrapped continuations. A line starting with three or more `#`, or with a `#` not followed by a space, is drawn as written.
- [OBJ-9g] Note text of at least one character between a `**` and the next `**` on the same line is drawn bold, without the markers, also across a wrap. A `**` with no closing `**` on its line is drawn as written.
- [OBJ-9h] A note line holding only three or more `-`, apart from trailing spaces, is drawn as a horizontal rule across the text width, one line high.
- [OBJ-9i] In note text, a `\` directly before a heading's `#`, a `**`, a rule's first `-` or a centered line's `->` makes that marker drawn as written, without the `\`; any other `\` is drawn as written.
- [OBJ-9j] Nothing else in note text is interpreted: HTML tags, links, `*` or `_` emphasis, lists and pipe tables are drawn as written.
- [OBJ-9k] Note wrapping and clipping are measured on the drawn text: a heading takes the larger line height of its level, and removed markers take no width.
- [OBJ-9l] A note with `wrap` off breaks its text only at its line breaks; a line wider than the box is overflow ([OBJ-9d]).
- [OBJ-9m] A new note's `size` prop defaults to 13.
- [OBJ-9n] A note line that opens with `->` and ends with `<-`, apart from trailing spaces, is centered: it is drawn without those markers, with the middle of its visible text, trailing spaces left out, at the middle of the text width, even when that puts it off the column grid of the lines around it, and each wrapped continuation is centered the same way on its own visible text. A heading line ([OBJ-9f]) is checked after its prefix; any other text before the `->`, spaces included, leaves the line drawn as written.
- [OBJ-9o] Spaces directly inside a centered line's `->` and `<-` are not drawn, so `-> Title <-` is drawn as `->Title<-` is.
- [OBJ-9p] A centered line wider than the text width starts at the text's left edge and overflows like any other line ([OBJ-9d], [OBJ-9l]).
- [OBJ-10] `image` props: `file` reference, `natural_w`, `natural_h`, `label`. (Umbrella ID over the prop set.)
- [OBJ-10b] A dropped or pasted image starts at its file's pixel size at 100% zoom ([UI-1b]), shrunk to fit within 100 world units on its longer side, keeping its aspect ratio; resizing it keeps that ratio ([UI-38]).
- [OBJ-11] (tombstone) withdrawn: corridors are replaced by lines ([OBJ-14]).
- [OBJ-11b] (tombstone) withdrawn: corridors are replaced by lines ([OBJ-14b]).
- [OBJ-12] (tombstone) withdrawn: doors are replaced by features ([OBJ-15]).
- [OBJ-12b] (tombstone) withdrawn: doors are replaced by features ([OBJ-15]).
- [OBJ-13] A `color` prop is `#` followed by six hexadecimal digits, in either case ([OPS-10t]).
- [OBJ-14] `line` props: `weight` (hair | fine | bold), `dash` (solid | dashed | dotted), `color`, `label`, `points`, exactly two ends, and optionally `bends` and `decorations`. Each end is either `{"dx", "dy"}` (Free, relative to the line anchor) or `{"object"}` (Attached to the object with that id); each bend is `{"dx", "dy"}`, relative to the line anchor. (Umbrella ID over the prop set.)
- [OBJ-14b] A line's `w` and `h` MUST be 0; its extent is defined by its ends.
- [OBJ-14c] A line MAY carry `bends`, its bend points in order from its first end to its last; omitted means none, and an empty `bends` is never sent.
- [OBJ-14d] A line MAY carry `decorations`, a list of distinct values from (double | crossed); omitted means none, an empty `decorations` is never sent or stored, and a received empty one means none.
- [OBJ-14e] The server lists a line's `decorations` in the order `double`, `crossed`, whatever order the op gave them in.
- [OBJ-15] `poi` props: `shape` (point | rect | ellipse | poly), `label`, fill `color`, `points` when `shape` is `poly` ([OBJ-16]), and optionally `icon` ([OBJ-15c]). (Umbrella ID over the prop set.)
- [OBJ-15b] A `point` POI has `w` and `h` of 0; its `x`, `y` is the point.
- [OBJ-15c] A POI MAY carry `icon`, one of `circle`, `square`, `triangle`, `diamond`, `star` and `cross`, whatever its `shape`; omitted means none.
- [OBJ-16] A polygon's `points` are its vertices in drawing order, each `{"x", "y"}` a fraction in [0,1] of the object's `w × h` box: 3 to 64 of them ([OPS-10z]).
- [OBJ-17] Rooms, hexes, frames, POIs, lines and images MAY carry `label_at` `{"dx", "dy"}`, the offset in world units of their drawn label from its default position; omitted means no offset.
- [OBJ-18] `frame` props: `weight` (hair | fine | bold), `dash` (solid | dashed | dotted), `color` and `label`, and optionally `square_scale` and `hex_scale` ([SCALE-4]). (Umbrella ID over the prop set.)
- [OBJ-19] `hex` props are `orientation` (`flat` or `pointy`), `label`, and fill `color`; `label_at` is optional per [OBJ-17].
- [OBJ-19b] A hex has positive `w` and `h`. Its longer span is its tip-to-tip size: `w` for `flat`, `h` for `pointy`. The shorter span divided by the longer span differs from `√3/2` by at most `1e-9`. The server checks the resulting object without rewriting its dimensions.

## ROOM — Room semantics

Containment:

- [ROOM-1] Rooms, hexes and frames are the only containers; the hierarchy has at most two parent links: ordinary object → room or hex → frame ([FRAME-1]).
- [ROOM-1b] A room's or hex's parent is empty or a frame, never a room, hex or another kind ([OPS-14], [OPS-15]).
- [ROOM-2] "Inside" means the object's center point lies within the room's or hex's outline; points on the boundary are inside.
- [ROOM-2b] A line is inside a room or hex when both its ends, at their resolved positions, lie within the room's or hex's outline; its bends play no part.
- [ROOM-3] The client computes parenting at creation and at drop-end, never mid-drag.
- [ROOM-3b] A dropped object other than a room, hex or frame takes the eligible room or hex that contains it with the smallest bounding-box area, or falls back per [FRAME-3b]; a POI snapped to a room outline instead takes that room ([UI-26g]). Rooms, hexes and frames follow [FRAME-3] and [FRAME-3c].
- [ROOM-3c] Drop-parent ties resolve to the topmost by `z`, then `id` ([OBJ-4c]).
- [ROOM-3d] Dragging an object out of every room, hex and frame unparents it.
- [ROOM-3e] Dropping a room or hex inside another room or hex never makes it its child: it is world-parented, or the child of a frame that contains it ([FRAME-3]).
- [ROOM-4] A patch changing `parent` MUST carry `{parent, x, y}` together, with coordinates against the new parent's anchor or the world.
- [ROOM-5] Moving a room or hex is one op on that container; its children's stored coordinates do not change and their world positions follow.
- [ROOM-6] (tombstone) withdrawn: deleting a room no longer frees its children; it deletes them ([ROOM-6c]).
- [ROOM-6b] (tombstone) withdrawn: a room's children are no longer converted and patched; they are deleted with the room ([ROOM-6c], [ROOM-6d]).
- [ROOM-6c] Deleting a room or hex deletes each object whose `parent` is that container in the same op, with one seq and one `op` event.
- [ROOM-6d] A room or hex delete's event carries the ids of the children it deleted in `deleted`: at the event's top level for a plain delete and on the delete in `op.ops` for a batch; clients remove those objects from their projection when they apply the event.
- [ROOM-6e] Rooms and hexes are never children of rooms or hexes: a visually overlapping peer is world-parented or in a frame and survives ([ROOM-1b], [ROOM-3e]).
- [ROOM-7] Shrinking a room or hex leaves children outside its walls parented; a resize that keeps the container's anchor leaves their coordinates unchanged ([ROOM-7b]).
- [ROOM-7b] A resize or a polygon edit ([UI-28] to [UI-28c]) that moves a container's anchor, a room's, hex's or frame's, sends the container's patch, then an `update` of `{parent, x, y}` for each of its children, naming the parent it has and offset against the anchor's move so that no child moves in the world, as one batch ([SYNC-12], [ROOM-4]); it is one undo step ([UNDO-3]).
- [ROOM-8] A room's or hex's children render above every room and hex, whatever their `z`.
- [ROOM-8b] Rooms and hexes render below every POI, note, image, line and frame, whatever their `z`.

Outlines:

- [ROOM-10] (tombstone) withdrawn: walls are no longer addressed; lines attach to whole objects ([LINE-2]). The table is kept for the record:

  | side | rect | triangle | hex | ellipse |
  |------|------|----------|-----|---------|
  | N    | N    | NE       | N   | N       |
  | NE   | E    | NE       | NE  | NE      |
  | E    | E    | NE       | SE  | E       |
  | SE   | S    | S        | SE  | SE      |
  | S    | S    | S        | S   | S       |
  | SW   | W    | S        | SW  | SW      |
  | W    | W    | NW       | NW  | W       |
  | NW   | N    | NW       | NW  | NW      |

- [ROOM-10b] Outlines of rooms and of `rect` and `poly` POIs are defined within the object's `w × h` box, clockwise from the first listed vertex. Rect: its four corners from top-left.
- [ROOM-10c] (tombstone) withdrawn: walls are no longer addressed ([ROOM-10]).
- [ROOM-10d] (tombstone) withdrawn: walls are no longer addressed ([ROOM-10]).
- [ROOM-10e] (tombstone) withdrawn: walls are no longer addressed ([ROOM-10]).
- [ROOM-10f] A `poly` outline joins its `points` ([OBJ-16]) in order, scaled to the object's `w × h` box, and closes back to the first.
- [ROOM-11b] (tombstone) withdrawn: doors are replaced by features, which carry no number ([OBJ-15]).
- [ROOM-11c] (tombstone) withdrawn: doors are replaced by features ([UI-31]).
- [ROOM-12] (tombstone) withdrawn: a new door lands where it is clicked ([ROOM-12c]) instead of spreading the wall's doors.
- [ROOM-12b] (tombstone) withdrawn: doors are replaced by features, which move like any object.
- [ROOM-12c] (tombstone) withdrawn: doors are replaced by features ([UI-26]).
- [ROOM-12d] (tombstone) withdrawn: doors are replaced by features, which snap like any object ([UI-8b]).
- [ROOM-13] (tombstone) withdrawn: doors are replaced by features.
- [ROOM-14] (tombstone) withdrawn: doors are replaced by features.

## FRAME — Frames

*(informative — a frame names a region of the map, such as a wing or a wood, and moves what lies in it as one. It is drawn as its box's border in its weight, dash and ink, with no fill, and its label in its own ink on a paper patch, so the border never shows through the text; this look is reviewed through screenshots.)*

Containment:

- [FRAME-1] A frame's children may be rooms and any objects other than frames; a frame never has a parent, so frames never nest ([OPS-14], [OPS-15]).
- [FRAME-2] An object is inside a frame as [ROOM-2] and [ROOM-2b] say for a room, with the frame's box as its outline; a room or hex is inside a frame when its center is.
- [FRAME-3] A room's or hex's drop-parent is the smallest frame containing it by area, the topmost by `z` on a tie, or none ([ROOM-3]).
- [FRAME-3b] An object other than a room, hex or frame that no room or hex contains takes the smallest frame containing it as its drop-parent, the topmost by `z` on a tie; an object in a room or hex belongs to a frame only through that container.
- [FRAME-3c] A frame's drop-parent is always the world, whether it is moved, pasted or duplicated.
- [FRAME-4] Drawing a frame adopts each world-parented room and object, other than a frame, that is inside it: the `add` and one `update` of `{parent, x, y}` per adopted object, against the frame's anchor, are one batch ([SYNC-12], [ROOM-4]).
- [FRAME-4b] Drawing a frame leaves every object that already has a parent, in a room or in another frame, where it is.
- [FRAME-4c] Pasting, duplicating or moving a frame adopts nothing.
- [FRAME-5] Moving a frame is one op on the frame; the stored coordinates of its children and of its rooms' and hexes' children do not change, and their world positions follow.
- [FRAME-6] Resizing a frame leaves its children its children, including those its new box leaves outside, and takes in no new ones; a resize that moves its anchor keeps them in place ([ROOM-7b]).
- [FRAME-7] Deleting a frame deletes only the frame: in the same op, each object whose `parent` is that frame becomes world-parented at its world position, and a room or hex keeps its own children.
- [FRAME-7b] A frame delete's event carries each release in `effects` as `{id, patch: {parent: "", x, y}}`, with `x, y` the object's world anchor: at the event's top level for a plain delete and on that delete in `op.ops` for a batch ([SYNC-11b]); clients apply effects as given ([LINE-4b]).

Rendering:

- [FRAME-8] Frames render with POIs, notes, lines and images, above every room and hex, ordered among them by `z`, then `id` ([OBJ-4c], [ROOM-8b]).
- [FRAME-9] The client draws a frame label's first line in its box's top edge, starting near its left end, and its later lines below the first inside the frame. The whole label block sits over the frame's paper patch and is offset per [UI-31c].
- [FRAME-10] A new frame's defaults are weight `fine`, dash `dashed`, color #4a4036 and an empty label.

Hits and gestures:

- [FRAME-11] A frame's drawn outline for hits ([UI-7c]) is its drawn border and its drawn label, never its interior.
- [FRAME-11b] With the select tool, a click under no object's drawn outline ([UI-7c]) that lies inside one or more frames' boxes hits the smallest of those frames, the topmost by `z` on a tie.
- [FRAME-12] With the room, frame, POI, note or line tool, a point inside a frame's box under no drawn outline counts as empty board ([UI-24c] to [UI-24e], [UI-26b], [UI-27]).
- [FRAME-13] With the select tool, a drag that starts inside a selected frame's box, under no drawn outline, moves the selection as dragging that frame would ([UI-37]), even where a smaller unselected frame also holds the point.
- [FRAME-14] The popover of one selected frame offers a color with the line inks' swatch row ([UI-47e]), the weight and dash pickers ([UI-56], [UI-57]), the scale fields ([SCALE-34]), the label field ([UI-29]), and front, back and delete; it has no size, shape, fill or decoration control. (Umbrella ID over the control set.)
- [FRAME-14b] A frame's weight, dash, color, label or scale changed in its popover is sent as one `update`.
- [FRAME-15] Dragging a rectangle with the frame tool adds a frame with that box on release, snapped per [UI-8b] and adopting per [FRAME-4]; a click without a drag adds nothing ([UI-24e]).
- [FRAME-16] While a frame delete is unconfirmed, the board marks only the frame as deleting, none of its children ([UI-71b], [UI-71c]).

## HEX — Hexes

- [HEX-1] A hex fills its six-vertex outline with its color and centers its label block on its box center, offset per [OBJ-17]. The flat-top outline in box fractions is `(0,½) (¼,0) (¾,0) (1,½) (¾,1) (¼,1)`, clockwise; pointy-top is `(½,0) (1,¼) (1,¾) (½,1) (0,¾) (0,¼)`. Hits, line attachment and line clipping use the drawn outline under the existing rules; an empty box corner is not part of the hex.
- [HEX-2] The hex tool offers orientation, Size and fill color. Its defaults are flat-top, size 40 world units, shown as `4` ([SCALE-20]), and `#d9d2c3`; a stamp has an empty label. Tool options follow [UI-33c] to [UI-33e] and [UI-33h].
- [HEX-3] A click with the hex tool uses the normal topmost hit test ([UI-7c]). If that hit is a hex, it selects it; otherwise it stamps one hex of the tool's settings with its center at the click before snapping, even if a hex lies beneath the hit. A drag draws a hex ([HEX-11]) wherever it starts, a hex included. Selection, returning to Select, and Shift follow [UI-24f] to [UI-24r].
- [HEX-4] Stamping, drawing, moving, resizing, pasting or duplicating a hex never takes in existing objects. A copy retains any descendants it carried under [UI-34i]. Ordinary objects placed or dropped in a hex can become its children under [ROOM-3b].
- [HEX-5] The board draws one guide. An active object-move gesture uses the grabbed object's guide: its orientation and size for a hex, the square guide otherwise. Outside such a gesture, the hex tool uses its own settings; another placing tool uses the square guide. With neither override, [HEX-5b] applies. The guide does not change merely because snap is off.
- [HEX-5b] Without a guide override, the first hex in selection order supplies its orientation and size for the hex guide; without a selected hex, the board shows the square guide. A hex resize holds its pre-gesture guide until release, then uses the resulting size.
- [HEX-6] For each orientation and size, one cell's box has world top-left `(0,0)`. For cell box `w × h`, the flat-top lattice adds integer combinations of `(3w/4,h/2)` and `(0,h)` to that cell's center; the pointy-top lattice adds integer combinations of `(w/2,3h/4)` and `(w,0)`. Pan, zoom and parent anchors do not move the lattice in the world.
- [HEX-7] With snap on, a stamp or hex-led move snaps the lead hex's unsnapped world center to the nearest center of its lattice by Euclidean distance, taking the smaller world `y`, then the smaller world `x`, on a tie. With snap off the position is free. Preview and release use the same rule; [UI-62c] still holds the snap preference from the start of a drag.
- [HEX-8] A hex handle resize keeps the opposite box corner fixed and uses the aspect-locked corner rule of [UI-38] with the hex's regular ratio. It never snaps. Existing children keep their parent and world positions under [ROOM-7b].
- [HEX-9] One selected hex offers a size field ([HEX-12]), fill color, label, front, back and delete; orientation is not edited in the selected-object popover. Size, color and label edits are ordinary updates.
- [HEX-10] A paste with a pointer on the board uses [UI-34d] and [UI-34e], applying [HEX-7] if the lead is a hex. With snap on and a hex lead, a duplicate or off-board paste takes the lead's nearest cell and adds the down-right neighbor vector of [HEX-6]: `(3w/4,h/2)` for flat-top, `(w/2,3h/4)` for pointy-top. Other copied roots keep their offsets from the lead. In all other cases the existing off-board and duplicate offsets and snapping apply.
- [HEX-11] A drag with the hex tool draws a hex of the tool's orientation and fill. The press is one corner of its box, which extends from it toward the pointer in any direction and takes the larger of the two regular sizes whose width or whose height reaches the pointer, the corner rule of [UI-38] that a handle resize uses ([HEX-8]). It has no minimum size and never snaps. It sends one `add` on release, unless the pointer is released at the press, which adds nothing ([UI-24g]). The hex tool's size stays as it was ([UI-33d]).
- [HEX-12] A selected hex's size field holds its tip-to-tip span ([OBJ-19b]) in plain squares ([SCALE-19]). A typed size sends one `update` of `w` and `h` that keeps the box's top-left corner and never snaps. The longer span is rounded as [SCALE-23] says; the shorter is `√3/2` of it, unrounded. A size that is not a positive number is refused without a notice, and the field shows the hex's size again.

## SCALE — Measurement scales

*(informative — a scale makes the ruler and sizes read as in-game distances: so many feet to a square, so many miles to a hex step. It changes only the numbers shown; nothing moves or resizes, and nothing converts between units. Below, □ stands for the square glyph and ⬡ for the hex glyph, however drawn. The scale button's, the panel's and the legend's look, including the legend keeping one size on screen at every zoom, is reviewed through screenshots.)*

What a scale is and where it lives:

- [SCALE-1] A scale is `{"amount", "unit"}`, read as `<amount> <unit>` (`5 ft`): one square ([OBJ-3]), or one step between neighbouring hex centres, is worth `amount` of `unit`.
- [SCALE-2] Chamber meta carries `square_scale` and `hex_scale`, each a scale or `null` when unset; a new chamber has both `null`.
- [SCALE-3] A `meta` patch MAY list `square_scale` or `hex_scale`: a scale sets it and `null` clears it; it is applied, broadcast and persisted like other chamber meta ([OPS-7]).
- [SCALE-4] A frame's props MAY carry `square_scale` and `hex_scale`, each a scale; omitted means the frame sets none. A frame sets a scale whenever it carries one, even one equal to the chamber's.
- [SCALE-5] The square scale in force in a frame is its own `square_scale` when it carries one, else the chamber's, and likewise for the hex scale; outside every frame the chamber's are in force.
- [SCALE-6] The server trims a scale's `unit` before checking and storing it.
- [SCALE-7] Reject `invalid_payload`: a scale, in a `meta` patch or a frame's props, whose `amount` is not positive, or whose `unit` is empty or longer than 16 characters after trimming, or holds a character [CHAM-1k] refuses in a chamber name.

How numbers are read:

- [SCALE-8] A world length read in squares is divided by 10 and, under a square scale, multiplied by its `amount` and followed by its `unit`; with no square scale it is followed by `sq`: 40 world units read `20 ft` under `5 ft` and `4 sq` under none.
- [SCALE-9] A world length read in steps of a hex is divided by that hex's step, its longer span times √3/2 (about 34.64 for size 40), and, under a hex scale, multiplied by its `amount` and followed by its `unit`; with no hex scale it is followed by `hex` (`1.74 hex`).
- [SCALE-10] An amount read from a world length ([SCALE-8], [SCALE-9]) keeps two decimals below 10, one below 100 and none from 100 on, with trailing zeros dropped: `3.75`, `15.9`, `1235`, `4`.
- [SCALE-41] Wherever a scale itself is shown (the scale button, the Chamber scale panel's and a frame's scale fields and their placeholders, a legend and a step line), its amount is written in full in plain decimal notation, never rounded ([SCALE-10]) nor in exponent form, so its field reads it back as the same scale ([SCALE-29]): `0.125 ft`, `0.0000001 mi`.

The ruler:

- [SCALE-11] A ruler measurement whose anchor ([UI-98c]), after any snapping ([UI-98d]), lies within a hex's drawn outline ([HEX-1]) reads in steps of the topmost such hex ([SCALE-9]), under the hex scale in force there, even when a square scale is in force; the guide in force plays no part ([HEX-5]).
- [SCALE-12] A ruler measurement whose anchor lies within no hex reads in squares ([SCALE-8]) under the square scale in force there, whatever the hex scale.
- [SCALE-13] The scales in force at a ruler's anchor are those of the smallest frame whose box contains it, the topmost by `z` on a tie, or the chamber's outside every frame ([SCALE-5]).
- [SCALE-14] While a set scale applies to a ruler measurement, the ruler also shows what one step is worth, `□ = 5 ft` or `⬡ = 6 mi`; reading plain `sq` or `hex`, it shows no such line.
- [SCALE-15] A ruler measurement fixes its step and scales when its first click sets its anchor. A later scale change by any member, or a resize, move or deletion of the hex or frame it found, leaves the measurement under way as it was. So does a snap toggle or zoom, which leave the anchor fixed ([UI-98e]). The next measurement reads them anew.

Sizes:

- [SCALE-16] An object's size, in its size readout and its size fields, reads in squares ([SCALE-8]) under the square scale in force in the frame it belongs to ([FRAME-3b]), directly or through its room or hex, or the chamber's when it belongs to none; it never reads in a hex scale.
- [SCALE-17] A room or POI being drawn reads its size under the square scale in force in the smallest frame whose box contains its box's centre, the topmost by `z` on a tie, or the chamber's.
- [SCALE-18] A frame's own size reads under its own square scale when it carries one, else the chamber's; a frame being drawn reads under the chamber's.
- [SCALE-19] A hex's own size reads in plain squares, whatever scale is in force: its resize readout for a flat hex of size 40 reads `4 × 3.46 sq`.
- [SCALE-20] The room and POI tools' size fields read under the chamber's square scale, whatever frame lies under the pointer; the hex tool's size field reads in plain squares ([HEX-2]).
- [SCALE-21] A size field shows its amount without a unit, rounded to the nearest shown amount ([SCALE-10]), and names its unit, the scale's or `sq`, beside the fields.
- [SCALE-22] Typing into a size field the amount it shows leaves that size as it was, even where the shown amount is rounded.
- [SCALE-23] Any other typed size is stored as the world length it stands for, rounded to the nearest 0.01 world unit: `10` under `3 ft` stores 33.33.
- [SCALE-24] Under the hex tool's size, the popover shows the chamber's hex scale as `⬡ = 6 mi`; with no chamber hex scale it shows no such line.

The chamber's scale controls:

- [SCALE-25] The top bar's scale button, named `chamber scale`, shows the chamber's set scales, `□ 5 ft` for the square scale then `⬡ 6 mi` for the hex scale, or `scale` when neither is set.
- [SCALE-26] Every member's scale button follows chamber scale changes from applied `meta` ops.
- [SCALE-27] Activating the scale button opens the Chamber scale panel, holding a square and a hex field with the chamber's scales as `<amount> <unit>`, blank when unset; activating it again closes the panel.
- [SCALE-28] A scale field commits its text when it loses focus or on Enter: a changed scale is sent as one `meta` op listing it, a cleared field as one listing `null`, and text that reads as the scale the field already holds, the same amount and unit ([SCALE-29]), sends nothing.
- [SCALE-29] A scale field reads its text as a positive number, with `.` or `,` as its decimal mark, then the unit, ignoring spaces around either: `5 ft`, `1.5m` and ` 1,5 m ` are readable.
- [SCALE-30] A scale field whose text it cannot read ([SCALE-29]), or whose unit [SCALE-7] refuses, sends nothing and shows its scale again, and the board shows the transient notice "A scale is a number and a unit, such as 5 ft." This holds for the Chamber scale panel's fields and a frame's scale fields.
- [SCALE-31] Esc while the Chamber scale panel is open closes it, whether or not focus is in one of its fields; text typed in a field and not yet committed is thrown away and nothing is sent.
- [SCALE-32] Esc that closes the Chamber scale panel does nothing else: the polygon being drawn ([UI-27d]), a ruler measurement ([UI-98g]), a pending note-focus request and the selection ([UI-97]) stay as they were.
- [SCALE-33] A press outside the Chamber scale panel closes it, committing a field's typed text as leaving the field does ([SCALE-28]).

A frame's own scale:

- [SCALE-34] The popover of one selected frame shows a square and a hex scale field holding the frame's own scales, blank where it sets none; a blank field's placeholder shows the chamber's scale, or `none` when the chamber sets none.
- [SCALE-35] A committed frame scale field sends an `update` whose props carry that scale, or carry no such scale when the field is cleared ([SCALE-28], [SCALE-30]).
- [SCALE-36] Under its scale fields, the popover of a frame that sets a scale reads `its own scale` beside a `follow chamber` button; that of a frame that sets none reads `blank follows the chamber`.
- [SCALE-37] `follow chamber` sends one `update` whose props carry neither scale.
- [SCALE-38] A frame that sets a scale draws a legend inside the lower-right corner of its box, in its ink, listing what it sets: `□ 1.5 m`, then `⬡ 6 mi`; a frame that sets none draws no legend.
- [SCALE-39] The board draws no legend while its zoom is below 50%.
- [SCALE-40] The board draws no legend on a frame whose box on screen is less than two and a half legends wide or three legends tall.

## CORR — Corridor anchoring

Corridors are replaced by lines (§LINE); a passage is drawn as a room.

- [CORR-1] (tombstone) withdrawn: replaced by [LINE-1].
- [CORR-2] (tombstone) withdrawn: replaced by [LINE-2].
- [CORR-3] (tombstone) withdrawn: replaced by [LINE-3].
- [CORR-3b] (tombstone) withdrawn: replaced by [LINE-3b].
- [CORR-4] (tombstone) withdrawn: replaced by [LINE-4].
- [CORR-4b] (tombstone) withdrawn: replaced by [LINE-4b].
- [CORR-5] (tombstone) withdrawn: replaced by [LINE-5].
- [CORR-5b] (tombstone) withdrawn: replaced by [LINE-5b].
- [CORR-5d] (tombstone) withdrawn: an attached end stores no position, so nothing is snapped.
- [CORR-5c] (tombstone) withdrawn: replaced by [LINE-5c].
- [CORR-6] (tombstone) withdrawn: a line has only its two ends ([OBJ-14]).
- [CORR-7] (tombstone) withdrawn: doors are replaced by features, which lines attach to as objects ([LINE-5]).
- [CORR-7b] (tombstone) withdrawn: doors are replaced by features ([LINE-3b]).
- [CORR-8] (tombstone) withdrawn: no `update` converts line ends; only a `delete` does ([LINE-4]).
- [CORR-8b] (tombstone) withdrawn: no `update` carries `effects` ([SYNC-3]).

## LINE — Lines

- [LINE-1] (tombstone) withdrawn: lines are parented like other objects ([ROOM-2b], [ROOM-3]).
- [LINE-2] An Attached end may name any live object except a line or a frame ([OPS-10y]).
- [LINE-3] The projection stores attachment references, never resolved coordinates.
- [LINE-3b] Moving, resizing or reparenting an object requires no line op: the ends attached to it follow on every client.
- [LINE-4] When an object is deleted, the server converts each line end attached to it to Free at that object's last world center, relative to the line anchor, as part of the delete.
- [LINE-4b] A delete event carries each conversion for every object that delete removes in `effects` as `{id, points}`: the line's two ends after the conversion, without its other props; clients set the line's `points` to them and keep its other props ([OBJ-14]).
- [LINE-4c] A room delete's event carries the line conversions for the room and for each child it deletes as effects on that same event ([LINE-4b], [ROOM-6c]).
- [LINE-4d] A delete's conversion of a line's ends ([LINE-4]) leaves the line's bends unchanged.
- [LINE-4e] A delete converts no end of a line that the same delete removes ([ROOM-6c]).
- [LINE-5] Releasing a dragged or freshly drawn line end attaches it to the topmost object other than a line or a frame whose drawn outline contains the pointer, or else to the object other than a frame whose drawn outline is nearest within snap distance.
- [LINE-5b] Snap distance is half a square ([OBJ-3]), measured from the unsnapped pointer position.
- [LINE-5c] A line end released away from every object is Free at its dropped position, snapped per [UI-8b].
- [LINE-6] A line's bends are fixed relative to its anchor: moving, resizing or deleting an object one of its ends is attached to leaves them where they are, and moving the line or the room it is a child of moves them with it.
- [LINE-7] Releasing a dragged line end parents the line per [ROOM-3] in the same `update` that sets the end.
- [LINE-7b] Moving, inserting or removing a bend never changes a line's parent.
- [LINE-8] A line with the `double` decoration is drawn as two rails in place of its single stroke, one on each side of its drawn path.
- [LINE-8b] A double line's rails keep one on-screen distance from its drawn path at every zoom.
- [LINE-9] A line with the `crossed` decoration is drawn with two ticks, each crossing its drawn path at right angles, one nearer each end than the middle of the path.

## OPS — Operations

- [OPS-1] Op types are `add`, `update`, `delete`, `meta`, `batch`, `revert`.
- [OPS-2] `add` carries a full object with a client-generated id. An id equal to a live object's id is rejected with `duplicate_id`.
- [OPS-2b] An id whose object has been deleted MAY be added again.
- [OPS-3] `update` carries a patch of top-level fields; listed fields are replaced and unlisted fields are untouched.
- [OPS-3b] A patch's `props` is replaced wholesale, never deep-merged.
- [OPS-3c] An `update` names the `kind` of the object it patches beside its `id`, so its `props` are read as that kind's props ([OPS-11]).
- [OPS-4] `id` and `kind` are immutable ([OPS-10h]).
- [OPS-5] `update` or `delete` naming an unknown id responds `{seq: null}`: the op is neither persisted nor broadcast.
- [OPS-6] (tombstone) withdrawn: `clear` is no longer an op type; a submitted `clear` is rejected as an unknown op type ([OPS-10o]).
- [OPS-6b] (tombstone) withdrawn: the board has no clear control and `clear` is no longer an op type ([OPS-1], [API-2]).
- [OPS-7] `meta` carries a chamber-meta patch with fields `name`, `skull`, `square_scale` and `hex_scale`; it is persisted and broadcast like object ops ([SKULL-2], [SCALE-3]).
- [OPS-8] Every op carries a client-generated `op_id` of 1 to 64 bytes. Resubmitting an applied op with the same `(client_id, op_id)` returns its original `seq` without re-applying or re-broadcasting it, provided the op is among that client's last 16 applied ops and was applied within the last 2 minutes.
- [OPS-8b] Rejected and no-op submissions are not remembered: a retry is evaluated afresh.
- [OPS-8c] An op MAY carry `age_ms`, a non-negative integer: the milliseconds since the client first submitted it, measured on the client's monotonic clock, so client and server clocks never need to agree. Absent means 0. A client sets it on every retry. An op with `age_ms` over 60000 is rejected with `stale_op`.
- [OPS-9] The server assigns each applied op the next `seq`, contiguous from 1 per chamber; application order is seq order.
- [OPS-9b] Conflicting updates resolve last-write-wins by seq per top-level field, with `props` as one field.
- [OPS-10] Validation rejects with the codes in §API, persisting and broadcasting nothing, and is evaluated against the object as it would be after the op. Umbrella over:
- [OPS-10a] (tombstone) withdrawn: rooms are no longer the only containers; replaced by [OPS-14].
- [OPS-10b] (tombstone) withdrawn: a room may have a frame as its parent; replaced by [OPS-15].
- [OPS-10c] (tombstone) withdrawn: ends attach to objects ([OPS-10y]).
- [OPS-10d] (tombstone) withdrawn: walls are no longer addressed.
- [OPS-10e] (tombstone) withdrawn: ellipse doors sit at any angle, so one side may hold several doors ([ROOM-13]).
- [OPS-10f] Reject `payload_too_large`: an op body over the [MEM-1b] limit.
- [OPS-10g] Reject `unknown_kind`: a `kind` outside [OBJ-6].
- [OPS-10h] Reject `immutable_field`: a patch naming `id` or `kind`.
- [OPS-10i] (tombstone) withdrawn: the grid period is no longer chamber meta ([OBJ-3]); a `grid_period` in a `meta` patch is an unknown field ([OPS-10o]).
- [OPS-10j] Reject `rotation_not_allowed`: non-zero `rot` on a room, hex, frame, line or POI.
- [OPS-10k] (tombstone) withdrawn: replaced by [OPS-10w].
- [OPS-10l] Reject `parent_without_coordinates`: a patch with `parent` lacking `x` or `y`.
- [OPS-10m] (tombstone) withdrawn: doors are replaced by features, which carry no number.
- [OPS-10n] Reject `invalid_size`: `w` or `h` not zero on a line or a `point` POI, or not positive on any other object, or hex dimensions failing [OBJ-19b].
- [OPS-10o] Reject `invalid_payload`: malformed JSON, a missing required field, a wrong type, an unknown field, an unknown enum value, a non-finite number, or an unknown op type.
- [OPS-10p] (tombstone) withdrawn: replaced by [OPS-10x].
- [OPS-10q] Reject `unknown_image`: an image `file` that is not an upload stored in this chamber.
- [OPS-10r] Reject `invalid_name`: a `meta` name failing [CHAM-1c] or [CHAM-1k].
- [OPS-10s] Reject `invalid_payload`: an `op_id` that is empty or longer than 64 bytes.
- [OPS-10t] Reject `invalid_payload`: a `color` failing [OBJ-13].
- [OPS-10u] (tombstone) withdrawn: replaced by [OPS-10x].
- [OPS-10v] (tombstone) withdrawn: doors are replaced by features, which lines attach to as objects ([OPS-10y]).
- [OPS-10w] (tombstone) withdrawn: a line may name a room as its `parent` ([ROOM-2b]).
- [OPS-10x] Reject `invalid_line`: a line with other than 2 ends, or with more than 32 bends.
- [OPS-10y] Reject `invalid_attachment`: an Attached end naming an object that is not live, a line, or a frame.
- [OPS-10z] Reject `invalid_polygon`: a `poly` room or POI with fewer than 3 or more than 64 `points`, a point coordinate outside [0,1], or `points` on any other shape.
- [OPS-11] Reject `kind_mismatch`: an `update` whose `kind` is not the kind of the live object its `id` names.
- [OPS-12] A `batch` carries an ordered list `ops` of `add`, `update` and `delete` ops, applied in list order as one op with one `seq`.
- [OPS-12b] Each op in a batch is validated per [OPS-10] against the state the ops before it in the batch left.
- [OPS-12c] If any op in a batch is rejected, the batch is rejected with that op's code, and none of its ops is applied, persisted or broadcast.
- [OPS-12d] An `update` or `delete` in a batch naming an unknown id is skipped and the rest of the batch applies; a batch whose every op is skipped responds `{seq: null}` ([OPS-5]).
- [OPS-12e] [OPS-8] and [OPS-8c] apply to a batch as a whole: its `op_id` and `age_ms` belong to the batch, and its ops carry neither.
- [OPS-12f] Reject `invalid_payload`: a `batch` whose `ops` is empty, that holds a `meta`, `batch` or `revert` op, or that holds an op carrying `op_id`, `age_ms` or `effects`.
- [OPS-13] Reject `invalid_payload` ([OPS-10]): a line's `decorations` naming the same value more than once.
- [OPS-14] Reject `parent_not_container` ([OPS-10]): an object other than a frame whose `parent` does not name a live room, hex or frame.
- [OPS-15] Reject `invalid_parent` ([OPS-10]): a frame with a non-empty `parent`, or a room or hex whose `parent` names a live room or hex.
- [OPS-16] A `revert` names the `seq` of an applied op other than a `meta`, and puts back every object that op changed as it was just before that op applied: its target or every op of a batch, every effect and every deleted id. It applies as one op with one seq.
- [OPS-16b] Each object, live or deleted, reflects the last op that added, changed or deleted it; an object a revert puts back reflects the op it reflected just before the reverted op.
- [OPS-16c] Reject `revert_superseded`: a `revert` when any object the named op changed no longer reflects what it reflected just after that op applied ([OPS-16b]).
- [OPS-16d] Reject `revert_expired`: a `revert` naming a seq whose revert record the server does not hold ([MEM-1m]), such as a `meta` op's, one not yet applied, one dropped from the records, or one applied before the chamber last loaded.
- [OPS-16e] A `revert` is validated per [OPS-10], apart from [OPS-18] and [OPS-19] ([OPS-18c], [OPS-19b]), against the objects as it leaves them, and judged once on that end state: by [MEM-1j] as a batch is, and by [MEM-1a], which rejects it with `object_quota_exceeded` only when it leaves more objects than allowed and more than before it.
- [OPS-16f] Any member may revert any op, whoever applied it.
- [OPS-16g] A `revert` first puts back every object that existed before the named op, then deletes each object that did not, as a `delete` of it would delete it at that moment: a room or hex takes the objects whose parent it still is, a frame releases the children it still holds, and line ends still attached to it are freed, except on lines the revert also removes ([ROOM-6c], [FRAME-7], [LINE-4], [LINE-4e]).
- [OPS-16h] Reject `kind_mismatch`: a `revert` that would put back an object with a different `kind` than it has now ([OPS-4]).
- [OPS-17] Reject `invalid_payload` ([OPS-10]): an `add` whose object `id` is not a uuid, of any version, written as 32 lowercase hexadecimal digits in groups of 8, 4, 4, 4 and 12 joined by hyphens.
- [OPS-18] Reject `invalid_payload` ([OPS-10]): an `add` or `update`, alone or in a batch, that carries a note `text` or a `label` holding a control character other than tab and line feed (U+0000 to U+0008, U+000B to U+001F, U+007F to U+009F) or a line or paragraph separator (U+2028, U+2029).
- [OPS-18b] Reject `invalid_payload` ([OPS-10]): an `op_id` holding a control character U+0000 to U+001F or U+007F to U+009F, or U+2028 or U+2029.
- [OPS-18c] A `revert` puts back note text and labels as they were, whatever characters they hold; [OPS-18] judges only the text an `add` or `update` carries.
- [OPS-19] Reject `invalid_payload` ([OPS-10]): an `add` or `update`, alone or in a batch, that carries a `z` below −9007199254740991 or above 9007199254740991 (±(2^53−1), the integers a client holds exactly).
- [OPS-19b] A `revert` puts back each object's `z` as it was, whatever its value; [OPS-19] judges only the `z` an `add` or `update` carries.

## SYNC — Synchronization

- [SYNC-1] Transport is one SSE stream server→client and one POST per op client→server.
- [SYNC-2] On connect the first event is `snapshot`: `{client_id, meta: {name, skull, square_scale, hex_scale}, seq, objects[], peers[]}`. `seq` is 0 before any op has applied, and `peers` includes the connecting client.
- [SYNC-2b] Each applied op appears in the snapshot or as a later event for a connecting subscriber, exactly one of the two.
- [SYNC-3b] An `op` event's `op` is the op as applied, including any server-assigned `z`.
- [SYNC-3] Subsequent `op` events arrive in seq order without gaps, each with SSE `id: <seq>` and data `{seq, client_id, op, effects, deleted}`; `effects` and `deleted` are empty arrays unless a delete converted line ends, released a frame's children or deleted a room's or hex's children ([LINE-4b], [FRAME-7b], [ROOM-6d]); a batch carries its effects and deleted ids in its ops ([SYNC-11b]).
- [SYNC-3c] A `revert`'s `op` event carries the `op_id`, `type` and `seq` it was sent with, plus `ops`, what it applied: an `add` with the whole object for each object it re-adds; an `update` naming the object's `kind`, with the top-level fields it put back, `props` whole, for each object it changed; and `delete`s that together remove every object it removes, each carrying its own `effects` and `deleted` ids as in a batch ([SYNC-11b]); the adds and updates come before the deletes ([OPS-16g]). The event's `effects` lists `{id, points}` for each line whose ends alone it put back ([LINE-4b]), applied after `ops`.
- [SYNC-4] `presence` events carry `{status, client_id, name, count}`; `status` is `join`, `leave`, or `rename`.
- [SYNC-5] The server emits an SSE comment line roughly every `keepalive_seconds`.
- [SYNC-6] A reconnect performs a fresh full handshake with a new snapshot; `Last-Event-ID` is not consulted.
- [SYNC-6b] A reconnecting client keeps its `client_id`.
- [SYNC-7] A seat changes committed chamber state only from events, including for its own ops, which it matches by `op_id`.
- [SYNC-7b] A seat renders its gesture in progress as a local preview that is not chamber state and is discarded when the gesture's echo or rejection arrives.
- [SYNC-8] A drag emits no ops while moving and exactly one op on release.
- [SYNC-8b] A release with no net movement emits no op.
- [SYNC-9] A subscriber that stops reading is disconnected within `sse_write_timeout_seconds` of its stream filling up, and delivery to the other subscribers continues.
- [SYNC-9b] A dropped client resyncs via [SYNC-6].
- [SYNC-9c] An op other than a `revert` whose `op` event would be larger than 1 MiB on the stream is rejected with `event_too_large`, persisting and broadcasting nothing ([SYNC-3]).
- [SYNC-9d] A `revert`'s event of any size is sent as one event; no revert is rejected as `event_too_large`.
- [SYNC-9e] An event larger than 1 MiB does not count toward the 1 MiB a subscriber's stream may fall behind ([SYNC-9]): a subscriber that keeps reading receives it whole and stays connected, while smaller events behind it count as before.
- [SYNC-9f] A subscriber still receiving an event larger than 1 MiB when a second such event arrives is disconnected and resyncs ([SYNC-9b]).
- [SYNC-10] A client submits its ops one at a time, in the order issued, awaiting each response.
- [SYNC-11] The `op` event of a batch lists in `op.ops` only the ops that applied, in the order they applied.
- [SYNC-11b] Each `delete` in a batch's `op` event carries its own `effects` and `deleted` ids, as that delete alone would ([LINE-4b], [ROOM-6d]).
- [SYNC-12] A user action that comes to several ops sends them as one `batch`, and one that comes to a single op sends it plain; undo and redo send one `revert` ([UNDO-4]).
- [SYNC-13] A seat sends an op the server never answered again, with the same `op_id`, until the server answers it, its echo arrives, or a resync snapshot settles it ([OPS-8]).
- [SYNC-13b] The server never answered an op when its request fails, gets no response within the client's timeout, or gets status 502, 503 or 504 without an `error` in its body; any other answer settles the op.
- [SYNC-13c] A resent op carries `age_ms` ([OPS-8c]); its first send carries none.
- [SYNC-13d] A resent op whose earlier send was applied is applied once: its echo stops the resending, and an answer at or below the seq of the resync snapshot settles it.
- [SYNC-13e] A resent op keeps its preview until it is echoed or refused ([SYNC-7b]).
- [SYNC-13f] A resent op that is refused is settled like any refused op: its preview is discarded and a transient notice says why ([UNDO-11], [UI-11]).
- [SYNC-13g] A resend refused as `stale_op` shows a notice saying the change was not confirmed in time and the board shows what the server kept, never that it was refused.
- *(informative)* The client waits 250, 500, 1000 and 2000 ms, then 4000 ms repeatedly, between resends, and gives up on a request after 10 s; these are code constants covered by unit tests.
- [SYNC-14] A single op the server never answered leaves the event stream open: the board does not resync and the undo history is kept.
- [SYNC-14b] A second op in a row that the server never answered drops the event stream, which reopens with a fresh snapshot ([SYNC-6]).
- [SYNC-14c] When the event stream reopens, an op waiting to be resent is sent at once, without waiting out the rest of its delay.
- [SYNC-14d] An image upload the server never answered is not retried: it shows a transient notice and leaves the event stream open.
- [SYNC-15] While the event stream is disconnected or resyncing, edits are paused: an edit from a tool, a key, paste, the popover, the top bar, undo, redo or an image drop sends no op and no upload, and shows the transient notice "Edits are paused until the connection returns."
- [SYNC-15b] Edits resume once the resync snapshot applies.
- [SYNC-15c] While edits are paused, viewing, panning, zooming, selecting, copying and choosing a tool still work.
- [SYNC-15d] A gesture under way when edits pause is refused at release: its preview is discarded and the paused notice shows.
- [SYNC-15e] An op the server has not answered does not pause edits while the event stream is open; an edit made meanwhile is sent after it ([SYNC-10]).
- [SYNC-15f] A note's text committed while edits are paused is held: the board draws it on the note, and it is committed once the resync snapshot applies ([UI-42e]).
- [SYNC-15g] Held note text whose note is gone once the resync snapshot applies is dropped and sends no op ([UI-42g]).
- [SYNC-15h] A chamber name committed while edits are paused is refused, and the chamber name field keeps the typed text.
- [SYNC-16] A seat's outbox holds every op it has issued until it settles: one in-flight op awaiting its answer or echo and the unposted ops waiting behind it ([SYNC-10], [SYNC-13]).
- [SYNC-16b] Only an unposted op in the outbox MAY be discarded; the in-flight op is never discarded, and a settled op has left the outbox ([SYNC-10]).
- [SYNC-16c] When an unposted `update` in the outbox is followed by another unposted `update` of the same object, the later op replaces both and carries the union of their patches, the later value winning per top-level field, with `props` as one field and `parent`, `x` and `y` as one group ([OPS-3], [OPS-9b], [ROOM-4]).
- [SYNC-16d] An unposted `add` and `delete` naming the same id cancel in the outbox; when the add names a room, hex or frame, every unposted add whose `parent` names it, directly or through a cancelled room or hex, is discarded with them ([OPS-14]).
- [SYNC-16e] An op discarded from the outbox is settled at once: it is never posted, retried, given `age_ms`, remembered by [OPS-8], or revived by a resync; its marks and chip count end immediately ([UI-78]) and its action leaves no history step ([UNDO-16]).
- [SYNC-16f] An op from another seat never enters this seat's outbox, so it never causes a discard ([OPS-9b]); another tab is a different seat.
- [SYNC-16g] An in-flight op and any `meta`, `batch` or `revert` op stay in the outbox until they settle; they are never discarded, merged, or used to merge another op ([OPS-7], [SKULL-13], [SYNC-12]).
- [SYNC-16h] (tombstone) withdrawn: undo and redo send a `revert`, which the outbox never discards ([SYNC-16g]), so no undo or redo step is handed back.

## UNDO — Undo & redo

Undo is a client feature built on the `revert` op: each seat keeps its own steps and undoes one by asking the server to revert the op that made it ([OPS-16]); the server knows nothing of seats, steps or redo. Undo never overwrites another member's edit: the server refuses a revert once anything the op changed has been changed by an op that still stands ([OPS-16c]).

- [UNDO-1] Each seat keeps its own in-memory undo history, neither synced nor persisted.
- [UNDO-2] Only ops from this seat's user actions that were applied enter the history, whether their echo arrived or a resync snapshot settled them ([SYNC-13d]); ops sent by undo or redo never do.
- [UNDO-3] One user action is one undo step, including a bulk action of many ops; actions whose ops merge in the outbox share one step.
- [UNDO-3b] (tombstone) withdrawn: the server puts back everything a reverted op changed as one op ([OPS-16]), so the client sends no inverse ops to order.
- [UNDO-4] Undo sends a `revert` naming the seq of the op that last applied the step: its action's op, or the revert its latest redo sent; redo sends a `revert` naming the seq of the revert that undid it ([OPS-16]). Each carries a new `op_id`.
- [UNDO-5] Undoing an `add` deletes the object.
- [UNDO-6] Undoing an `update` restores the patched fields to their values just before that update applied.
- [UNDO-7] Undoing a `delete` re-adds the object with its original `id`, `z`, `props`, and position.
- [UNDO-7b] (tombstone) withdrawn: undo no longer re-parents children from effects; it re-adds the children the delete removed ([UNDO-7d]).
- [UNDO-7d] Undoing a room or hex delete re-adds the container and every child listed in that delete's `deleted` ids, restoring each object's original id, parent, position, z and props.
- [UNDO-7c] Undoing a `delete` re-attaches each line end from that delete's `effects`.
- [UNDO-7e] Undoing a frame delete re-adds the frame and returns each object that delete's `effects` released to the frame at its former position ([FRAME-7b]).
- [UNDO-8] Redo re-applies the most recently undone step.
- [UNDO-8b] A new user action empties the redo list.
- [UNDO-9] The history holds the latest 100 steps; older steps are dropped.
- [UNDO-10] (tombstone) withdrawn: a step whose target another member deleted is superseded ([UNDO-14]).
- [UNDO-11] When the revert of an undo or redo is rejected, the step is discarded and the client shows a transient notice.
- [UNDO-12] `meta` ops, including skull toggles, never enter the history.
- [UNDO-12b] (tombstone) withdrawn: `clear` is not an op type, so no clear event exists to empty the undo and redo lists ([OPS-1]).
- [UNDO-13] Undo and redo are Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z.
- [UNDO-13b] While a note's text is being edited, the keyboard shortcuts act on the text and not on the history.
- [UNDO-14] A step cannot be undone once an op that still stands has changed any object the step changed, counting every op of a batch, every op's `effects` and every delete's `deleted` ids, whatever seat sent that op ([OPS-16c]): its revert is rejected as `revert_superseded`, the step is discarded, and the client shows the transient notice "Cannot undo."
- [UNDO-14b] Redo is superseded by the same rule as undo.
- [UNDO-14c] Supersession is per object: another member's edits to objects the step did not change leave it undoable.
- [UNDO-15] (tombstone) withdrawn: every step is undone and redone by one `revert` ([UNDO-4]), whatever it held.
- [UNDO-16] An action whose op is discarded from the outbox leaves no undo step; only surviving ops land as steps ([UNDO-2]).
- [UNDO-16b] When several actions' updates merge into one outbox op, the surviving op is one step whose undo restores the object to its state before the earliest discarded action ([UNDO-3], [SYNC-16c]).
- [UNDO-17] A step blocked by another op becomes undoable again once that op is reverted, as long as nothing else has changed the step's objects since ([OPS-16b]).
- [UNDO-18] An undo or redo whose revert is rejected as `revert_expired` ([OPS-16d]) discards the step and shows the transient notice "That is too old to undo."
- [UNDO-19] While this seat's outbox holds an op other than a `meta` ([SYNC-16]), undo and redo do nothing: they send no op, leave both lists as they are and show no notice. While edits are paused, [SYNC-15] applies instead and its notice shows.
- [UNDO-20] A resync ([SYNC-6]) keeps both lists: each step is undone or redone as before, and the server refuses one that is superseded or expired ([UNDO-14], [UNDO-18]).
- [UNDO-21] While this seat has an image add whose add op is not yet issued ([UI-70c]), undo and redo do nothing: they send no op, leave both lists as they are and show no notice. While edits are paused, [SYNC-15] applies instead and its notice shows.

## PER — Persistence & projections

- [PER-1] Each chamber's state lives under its own directory, `<data_dir>/chambers/{id}/`, so removing that directory removes the chamber.
- [PER-2] Every applied op is recorded in an op log with its seq, op_id, client_id, type, payload, and timestamp.
- [PER-2b] An applied op MUST be written to storage within `flush_interval_seconds`, and before its chamber unloads or the server stops gracefully. A server process crash MAY lose ops not yet written.
- [PER-2c] After a crash, storage MUST hold each chamber's state as of some seq, with the projection and that seq agreeing. The op log holds a contiguous run of seqs ending at that seq, possibly empty after truncation ([PER-4]), except where a permanent write failure dropped ops: the chamber's full in-memory state is then written to storage, and the op log keeps the gap.
- [PER-2d] (tombstone) withdrawn: which events the server logs, and their names, levels and fields, live in the code and its unit tests, not in the spec (ADR 0043).
- [PER-2e] When a chamber's last subscriber disconnects, its unwritten ops MUST be written without waiting for `flush_interval_seconds`.
- [PER-2f] Acknowledged ops dropped without being written, by a permanent write failure ([PER-2c]) or because the chamber's directory was removed ([PER-1]), are logged at error with the chamber's id and how many ops were dropped.
- [PER-2g] The full state that [PER-2c] writes is the chamber's meta, every object, its seq and each client's recent ops of [OPS-8], and it replaces the stored projection in one write, so a restart serves the chamber as memory held it and [PER-3b] holds for the dropped ops too.
- [PER-2h] A chamber's full state ([PER-2c]) is written without waiting for its members to leave, and in any case before the chamber unloads or the server stops gracefully, as its ops are ([PER-2b]).
- [PER-2i] A full state that fails permanently drops the ops waiting to be written with it, which [PER-2f] reports, so they no longer wait for the stop ([PER-7b]); the chamber still needs its full state.
- [PER-3] A restarted server serves the same chamber state and continues the same `seq` sequence.
- [PER-3b] A restart keeps each client's recent ops of [OPS-8] whatever the op log holds, so a retry after a restart returns the op's original `seq`.
- [PER-4] A chamber's op log is truncated to its newest ops whose bytes ([PER-4e]) total at most `op_log_retain_bytes`; truncation has no client-visible effect.
- [PER-4b] (tombstone) withdrawn: the op log is truncated by its bytes, not by a count of seqs ([PER-4f]).
- [PER-4c] (tombstone) withdrawn: which events the server logs, and their names, levels and fields, live in the code and its unit tests, not in the spec (ADR 0043).
- [PER-4d] With `op_log_retain_bytes` at 0, a truncation removes every op from the op log, which a write starts only past the slack ([PER-4f]).
- [PER-4e] An op's bytes in the op log are the stored bytes of each field [PER-2] records for it, its seq and timestamp counting 8 bytes each. Its payload holds the op as applied with its effects and deleted ids, and for a `batch` or `revert` each op it applied.
- [PER-4f] A write of a chamber's ops that leaves its op log holding more than `op_log_retain_bytes + slack` bytes removes, in the same transaction, its oldest ops until the rest hold at most `op_log_retain_bytes`, where `slack` is `max(65536, ⌊op_log_retain_bytes / 10⌋)`.
- [PER-4g] Truncation never refuses an op: an op whose bytes alone exceed `op_log_retain_bytes` is applied and broadcast as any other.
- *(informative)* An existing chamber's op log is brought to the budget by its first write after an upgrade; its board, seq and recent ops are unchanged.
- [PER-5] Uploaded images are named by the SHA-256 of their content and live in the chamber's directory; uploading identical bytes twice returns the same `file`.
- [PER-5b] Image files are never auto-deleted in v1, which is what lets [UNDO-7] restore a deleted image.
- [PER-6] A copy of the data directory taken while the server is stopped is a complete backup.
- [PER-7] On SIGTERM the server closes its streams and storage and exits with status 0 once every acknowledged op is written.
- [PER-7b] If acknowledged ops still cannot be written when the server stops, it logs at error, once per affected chamber, the chamber's id and how many of its ops were lost, and exits with a non-zero status.
- [PER-7c] [PER-7b] counts only ops still waiting to be written at the stop: a chamber whose full state ([PER-2c]) still cannot be written, with no such op, does not make the exit status non-zero, though storage then lacks what its dropped ops changed.
- [PER-8] Before either listener opens, the server attempts to upgrade every chamber database in a supported older format, starting with version 9, the first released format.
- [PER-8b] An upgrade changes a chamber database and records the new version in one transaction; if the upgrade fails, none of its changes take effect, and the server continues startup.
- [PER-8c] Once the server is serving, an existing chamber database is read or written only if its format version matches the build's; an open that finds another version fails and does not attempt an upgrade.

## MEM — Resource limits & eviction

- [MEM-1] Quota values are configurable per [CONF-3]. One ID per row:

  | ID       | Quota                 | Config key                       | Default | Rejection code          |
  |----------|-----------------------|----------------------------------|---------|-------------------------|
  | [MEM-1a] | objects per chamber   | `quotas.objects_per_chamber`     | 10000   | `object_quota_exceeded` |
  | [MEM-1b] | op body bytes         | `quotas.op_payload_bytes`        | 262144  | `payload_too_large`     |
  | [MEM-1c] | image file bytes      | `quotas.image_bytes`             | 10485760 | `image_too_large`      |
  | [MEM-1d] | image bytes per chamber | `quotas.chamber_images_bytes`  | 524288000 | `image_quota_exceeded` |
  | [MEM-1e] | SSE connections per chamber | `quotas.subscribers_per_chamber` | 32 | `subscriber_limit`      |
  | [MEM-1f] | chambers per server   | `quotas.chambers`                | 1000    | `chamber_limit`         |
  | [MEM-1h] | chamber state bytes   | `quotas.chamber_state_bytes`     | 16777216 | `state_quota_exceeded` |
  | [MEM-1l] | revert record bytes   | `quotas.revert_bytes`            | 33554432 | `revert_expired`       |
  | [MEM-1p] | image pixels          | `quotas.image_pixels`            | 67108864 | `image_too_large`      |

- [MEM-1g] [MEM-1d] counts each distinct image once.
- [MEM-1i] [MEM-1h] counts a chamber's estimated object bytes: the bytes of each live object's id, parent and prop strings (label, note text, color, an image's `file` name, a frame's scale units), its polygon points, line ends, bends and decorations, plus a fixed allowance per object. Chamber meta, members, remembered ops and uploaded image bytes do not count ([MEM-1d] covers those).
- [MEM-1j] An `add`, `update` or `batch` that leaves the chamber's estimated object bytes over [MEM-1h] and larger than before it is rejected with `state_quota_exceeded`, persisting and broadcasting nothing; a batch is judged once, after its last op ([OPS-12c]).
- [MEM-1k] A chamber already over [MEM-1h], such as after the operator lowered it, loads as before ([MEM-3b]) and still applies ops that leave it no larger, such as moves, deletes and shortened text.
- [MEM-1m] The server keeps a revert record for each applied op other than a `meta`, holding each object the op changed as it was just before. A record counts [MEM-1i]'s fixed allowance once, plus each object it holds as [MEM-1i] counts it, or as the fixed allowance plus its id when the object did not exist before. While a chamber's records exceed [MEM-1l], the oldest is dropped, so a record larger than [MEM-1l] on its own is never kept.
- [MEM-1n] Revert records are kept only in memory: a chamber that unloads or is evicted, and a server that restarts, keeps none ([MEM-3], [MEM-4], [PER-3]).
- [MEM-1o] Revert records count toward the estimated loaded bytes of [MEM-4] and never toward [MEM-1h].
- [MEM-1q] [MEM-1p] counts an upload's width times its height as its header declares them ([API-5]); for a GIF, the width and height of the smallest box holding its logical screen and every frame's rectangle.
- [MEM-1r] [MEM-1p] is checked only when an image is uploaded: a stored image over it, such as one uploaded before the operator lowered it, is still served ([API-10g]).
- [MEM-2] A quota violation is rejected with its machine-readable code, and the client surfaces a transient notice.
- [MEM-3] A chamber with no subscribers for `idle_unload_seconds` is unloaded.
- [MEM-3b] Unloading and reloading MUST be transparent: the next request reloads the chamber and returns identical state.
- [MEM-3c] (tombstone) withdrawn: which events the server logs, and their names, levels and fields, live in the code and its unit tests, not in the spec (ADR 0043).
- [MEM-3d] A chamber whose full state ([PER-2c]) is not yet written stays loaded whatever [MEM-3] and [MEM-4] say, so a reload never rolls it back ([MEM-3b]); once the full state is written, the chamber unloads and is evicted as any other.
- [MEM-4] When loaded chambers exceed `max_loaded_chambers` or estimated loaded bytes exceed `max_loaded_bytes`, the server evicts least-recently-used idle chambers.
- [MEM-4b] A chamber with live subscribers MUST NOT be evicted.
- *(informative)* `max_loaded_bytes` only picks idle chambers to evict ([MEM-4]) and refuses nothing. Each chamber's state is bounded by [MEM-1h], and each join briefly holds about twice its chamber's state while its snapshot is copied and rendered (ADR 0021), or up to about three times for text made of quotes, backslashes, tabs and line breaks, which the snapshot writes in two bytes each ([API-13b]); text stored before control characters were refused ([OPS-18]) can still reach about seven times, so memory across the server grows with the chambers that hold an event stream; an operator bounds those with `creation.mode = danake` ([CONF-8]), `quotas.chambers` ([MEM-1f]) and the reverse proxy's connection limits.
- [MEM-5] A connection that receives no byte for `read_timeout_seconds`, while it waits for a request or while it reads one, is closed without a response.
- [MEM-5b] A request whose head has not arrived in full `head_timeout_seconds` after its first byte gets no response: the server closes its connection, however steadily its bytes arrive.
- [MEM-5c] A request whose body has not arrived in full `body_timeout_seconds` after its head gets no response: the server closes its connection, however steadily its bytes arrive.
- [MEM-5d] When the server closes a connection after answering a request, such as one it refused before reading it in full, it closes it at most `body_timeout_seconds` after that answer, however steadily the client keeps sending.
- [MEM-5e] A response other than an event stream that has not been sent in full `response_timeout_seconds` after it began is cut off by closing the connection, however steadily the client reads it.
- [MEM-5f] None of [MEM-5] to [MEM-5e] closes an event stream: it stays open while its member reads it, whether or not the member sends anything ([SYNC-9]).

## CONF — Server configuration

- [CONF-1] The server MUST run with no configuration: every setting has the default in [CONF-3].
- [CONF-2] Configuration is read from `./cudgelvtt.conf`, or the path given by `--config`, when that file exists. Lines are `key = value`; blank lines and lines starting with `#` are ignored.
- [CONF-2b] Each key MAY be overridden by the environment variable `VTT_` + the uppercased key with `.` replaced by `_`; the environment wins over the file.
- [CONF-2c] An unknown key in the config file, or an invalid value of any key, whether or not it is in effect ([CONF-3]), makes the server exit non-zero at startup with a message naming the key; an environment variable starting with `VTT_` that names no key is ignored.
- [CONF-3] Keys and defaults (umbrella ID over the table). A key set while its "In effect when" condition does not hold has no effect, but its value is still checked ([CONF-2c]):

  | Key                         | Default     | Meaning                                         | In effect when              |
  |-----------------------------|-------------|-------------------------------------------------|-----------------------------|
  | `listen.host`               | `0.0.0.0`   | bind address                                    | always                      |
  | `listen.port`               | `8080`      | bind port                                       | always                      |
  | `data_dir`                  | `./data`    | chamber stores + images                         | always                      |
  | `public_base_url`           | `""`        | prefix for the `url` in `POST /chambers`, and an origin writes are accepted from ([API-14c]); empty means a relative `/c/{id}` | always                      |
  | `quotas.*`                  | per [MEM-1] | the nine quota values                           | always                      |
  | `idle_unload_seconds`       | `900`       | [MEM-3]; fractions allowed                      | always                      |
  | `max_loaded_chambers`       | `64`        | [MEM-4]                                         | always                      |
  | `max_loaded_bytes`          | `536870912` | [MEM-4]                                         | always                      |
  | `keepalive_seconds`         | `20`        | [SYNC-5]; fractions allowed                     | always                      |
  | `sse_write_timeout_seconds` | `10`        | [SYNC-9]; fractions allowed                     | always                      |
  | `read_timeout_seconds`      | `15`        | [MEM-5]; fractions allowed                      | always                      |
  | `head_timeout_seconds`      | `10`        | [MEM-5b]; fractions allowed                     | always                      |
  | `body_timeout_seconds`      | `120`       | [MEM-5c], [MEM-5d]; fractions allowed           | always                      |
  | `response_timeout_seconds`  | `120`       | [MEM-5e]; fractions allowed                     | always                      |
  | `session_ttl_seconds`       | `2592000`   | [CHAM-4b]; 30 days                              | always                      |
  | `op_log_retain_bytes`       | `67108864`  | [PER-4]; op bytes ([PER-4e]) kept, 0 keeps none after each truncation | always                      |
  | `op_log_retain`             | —           | withdrawn ([PER-4b]); checked as a count, has no effect | never                       |
  | `flush_interval_seconds`    | `0.1`       | [PER-2b]; fractions allowed                     | always                      |
  | `log_level`                 | `info`      | debug, info, warn, error; [CONF-4c]             | always                      |
  | `metrics.enable`            | `false`     | [CONF-5]; `true` or `false`                     | always                      |
  | `metrics.host`              | `127.0.0.1` | [CONF-5b]; metrics bind address                 | `metrics.enable` is `true`  |
  | `metrics.port`              | `9464`      | [CONF-5b]; metrics bind port                    | `metrics.enable` is `true`  |
  | `creation.mode`             | `free`      | [CONF-8]; `free` or `danake`                    | always                      |
  | `creation.danake`           | `""`        | [CONF-8b]; the operator's danake                | `creation.mode` is `danake` |
  | `landing.source_url`        | `https://github.com/pierec/cudgelvtt` | [CONF-9], [UI-87]; the source link on the landing page and a chamber's join page, empty hides it | always |

- [CONF-4] Each server log line, startup errors included, is a sequence of space-separated `key=value` fields that begins with `ts=<UTC timestamp in RFC 3339 form with millisecond precision and a Z suffix>`, `level=<debug|info|warn|error>`, and `event=<event name>`.
- [CONF-4b] A field value that is empty, or holds whitespace, a double quote, an equals sign, a backslash, a control character, a line or paragraph separator, or bytes that are not UTF-8, is written double-quoted with backslash escapes, so each logged event is exactly one line.
- [CONF-4c] The server writes a log line only when its level is at or above `log_level`, in the order debug, info, warn, error.
- [CONF-4d] Apart from [CONF-7], the server writes its log to standard error and nothing to standard output.
- [CONF-4e] Every log line written while the server handles a request carries `request_id=<the request's id>`, whatever code writes it.
- [CONF-4f] A line logged when a client's first connection to a chamber begins, or its last one ends, carries the `request_id` of that event stream request, however the connection ends.
- [CONF-4g] A log line written outside any request carries no `request_id`. This covers storage writes, idle unloads and evictions, and startup, including the line announcing the listening address.
- [CONF-4h] No server log line contains the network address a client connects from, at any level.
- [CONF-5] With `metrics.enable` false, the server listens only on `listen.host`:`listen.port`.
- [CONF-5b] With `metrics.enable` true, the server also listens on `metrics.host`:`metrics.port` and answers `GET /metrics` there with 200, `Content-Type: text/plain; version=0.0.4; charset=utf-8`, and the metrics of [CONF-6] in the Prometheus text exposition format. Any other route on that listener responds 404.
- [CONF-5c] The public listener never serves metrics: `GET /metrics` there responds 404 `not_found`.
- [CONF-5d] With `metrics.enable` true, a metrics listener that cannot bind makes the server exit non-zero at startup.
- [CONF-5e] Metrics are aggregates over the whole server. Only `cudgelvtt_build_info` carries a label, `version`, naming the build; no metric contains a chamber id, an obol, a client id, a display name or a client address.
- [CONF-6] The server's metrics (umbrella ID over the table):

  | Metric                              | Type    | Meaning                                                                          |
  |-------------------------------------|---------|----------------------------------------------------------------------------------|
  | `cudgelvtt_chambers_loaded`         | gauge   | chambers in memory now                                                           |
  | `cudgelvtt_chamber_loads_total`     | counter | chambers loaded from storage, the first load after creation included ([MEM-3b]) |
  | `cudgelvtt_chamber_unloads_total`   | counter | idle chambers unloaded ([MEM-3])                                                 |
  | `cudgelvtt_chamber_evictions_total` | counter | idle chambers evicted over a limit ([MEM-4])                                     |
  | `cudgelvtt_loaded_bytes`            | gauge   | the estimated loaded bytes [MEM-4] compares with `max_loaded_bytes`              |
  | `cudgelvtt_subscribers`             | gauge   | open event streams across all chambers                                           |
  | `cudgelvtt_ops_applied_total`       | counter | ops given a seq; a batch counts once, a no-op not at all                         |
  | `cudgelvtt_ops_written_total`       | counter | applied ops written to storage ([PER-2b])                                        |
  | `cudgelvtt_ops_lost_total`          | counter | applied ops dropped without being written ([PER-2f], [PER-7b])                   |
  | `cudgelvtt_build_info`              | gauge   | always 1; its `version` label is the build's version ([CONF-7])                  |

- [CONF-6b] Each metric has one `# HELP` line, one `# TYPE` line, and one sample, without labels except the one [CONF-5e] allows. Counters start at 0 when the server starts.
- [CONF-6c] Once every applied op has been written or dropped, `cudgelvtt_ops_written_total` plus `cudgelvtt_ops_lost_total` equals `cudgelvtt_ops_applied_total`.
- [CONF-7] With `--version` anywhere among its arguments, the server prints one line, `cudgelvtt <version>`, to standard output and exits 0, without reading configuration, creating `data_dir` or listening. `<version>` is the build's version, a Semantic Versioning 2.0 version; every place the product shows its version shows this same string.
- [CONF-8] `creation.mode` decides who may create chambers: `free` lets anyone ([CHAM-1]), and `danake` requires the operator's danake ([CHAM-1e]). Joining is the same in every creation mode.
- [CONF-8b] A `creation.danake` with 1 to 7 characters left after removing hyphens and whitespace makes the server exit non-zero at startup with a message naming `creation.danake`, in every creation mode; in the `danake` mode, so does an empty one.
- [CONF-9] `landing.source_url` is either empty or an absolute URL that starts with `http://` or `https://`, followed by a host of at least one character before any `/`, `?`, `#` or `:`, and contains no whitespace or control character. Any other value makes the server exit non-zero at startup with a message naming `landing.source_url` ([CONF-2c]).

## API — API surface

- [API-1] The route table below is normative (umbrella ID over the routes):

| Route                    | Session | Success                                                      |
|--------------------------|---------|--------------------------------------------------------------|
| `GET /`                  | no      | 200 landing page: create-chamber + join forms                |
| `GET /static/{path}`     | no      | 200 embedded asset; 304 when revalidated ([API-10b])         |
| `POST /chambers`         | no      | 201 `{id, obol, url}`                                        |
| `POST /join`             | no      | 200 `{id, client_id, name, url}` + session cookie            |
| `GET /c/{id}`            | no      | 200 board shell with a valid session, else 303 to `/c/{id}/join` |
| `GET /c/{id}/join`       | no      | 200 chamber join page; 303 to `/c/{id}` with a valid session |
| `GET /c/{id}/reveal`     | no      | 303 to `/c/{id}/join`; 303 to `/c/{id}` with a valid session |
| `POST /c/{id}/join`      | no      | 200 `{id, client_id, name, url}` + session cookie            |
| `POST /c/{id}/name`      | yes     | 200 `{client_id, name}` + session cookie                     |
| `GET /c/{id}/events`     | yes     | 200 SSE stream                                               |
| `POST /c/{id}/ops`       | yes     | 200 `{seq}`; `{seq: null}` for a no-op                       |
| `POST /c/{id}/signals`   | yes     | 200 `{}` ([BECKON-8], [API-11])                              |
| `POST /c/{id}/img`       | yes     | 201 `{file, natural_w, natural_h}`; raw image bytes as body  |
| `GET /c/{id}/img/{file}` | yes     | 200 image bytes                                              |

- [API-2] The op envelopes below are normative (umbrella ID over the six shapes):

```json
{ "op_id": "uuid", "type": "add",    "object": { "...full object..." } }
{ "op_id": "uuid", "type": "update", "id": "...", "kind": "room", "patch": { "x": 10, "props": { "...complete props..." } } }
{ "op_id": "uuid", "type": "delete", "id": "..." }
{ "op_id": "uuid", "type": "meta",   "patch": { "name": "The Sunken Vault" } }
{ "op_id": "uuid", "type": "batch",  "ops": [ { "type": "update", "id": "...", "kind": "note", "patch": { "x": 10 } }, { "type": "delete", "id": "..." } ] }
{ "op_id": "uuid", "type": "revert", "seq": 42 }
```

- [API-3] Routes marked "yes" in [API-1] require the session cookie ([CHAM-6]).
- [API-4] An error response has the status the table below gives its code, and its body is JSON `{error: "<code>"}`, except where [API-12] makes it the error page (umbrella ID over the table):

  | Status | Codes |
  |--------|-------|
  | 400 | `invalid_payload` |
  | 401 | `invalid_session` |
  | 403 | `invalid_obol`, `invalid_danake`, `cross_origin` |
  | 404 | `unknown_chamber`, `not_found` |
  | 409 | `duplicate_id`, `stale_op`, `name_taken`, `not_connected`, `revert_superseded`, `revert_expired` |
  | 413 | `payload_too_large`, `image_too_large` |
  | 415 | `unsupported_image`, `unsupported_media_type` |
  | 422 | `invalid_name`, `invalid_display_name`, `parent_not_container`, `invalid_parent`, `invalid_attachment`, `unknown_kind`, `kind_mismatch`, `immutable_field`, `rotation_not_allowed`, `parent_without_coordinates`, `invalid_size`, `invalid_line`, `invalid_polygon`, `unknown_image`, `object_quota_exceeded`, `image_quota_exceeded`, `state_quota_exceeded`, `event_too_large` |
  | 429 | `subscriber_limit`, `chamber_limit` |

- [API-5] Image uploads accept PNG, JPEG, WebP, and GIF identified by magic bytes, whatever the declared type; anything else is rejected with `unsupported_image`.
- [API-6] Image responses carry the sniffed `Content-Type` and `X-Content-Type-Options: nosniff`.
- [API-8] `POST /chambers` takes a JSON body `{name?, danake?}`, `POST /join` and `POST /c/{id}/join` take `{obol}`, and `POST /c/{id}/name` takes `{name}`.
- [API-7] An image path that is not a stored file of this chamber, including any traversal attempt, responds 404 `not_found`.
- [API-9] Every response carries an `X-Request-Id` header naming the request's id. That includes error responses, redirects, and the response head of an event stream.
- [API-9b] A request that carries exactly one `X-Request-Id` header takes that header's value as its id, when the value is 1 to 64 characters from `A-Z`, `a-z`, `0-9`, `.`, `_`, `:` and `-`. Otherwise, the server generates the id.
- [API-9c] A generated request id is 16 characters from the [CHAM-2] alphabet, drawn from a cryptographic random source.
- [API-10] Every `/static/` response other than a skull clip carries `Cache-Control: no-cache` and a strong `ETag`, a 304 included.
- [API-10b] A `/static/` request whose `If-None-Match` matches the asset's current tag responds 304 Not Modified, with no body.
- [API-10c] A `/static/` request with no `If-None-Match`, or with one that does not match the asset's current tag, responds 200 with the full asset.
- [API-10d] An asset's tag depends only on its bytes: it is the same across server restarts, and assets with different bytes carry different tags.
- [API-10e] An uploaded image response carries `Cache-Control: private, max-age=2592000, immutable` and a strong `ETag` whose content is the quoted SHA-256 hex name of the file. (Umbrella ID over the header pair.)
- [API-10f] An uploaded image request whose `If-None-Match` matches its current tag responds 304 with no body, after the session check of [CHAM-6].
- [API-10g] An uploaded image request with no `If-None-Match`, or with one that does not match, responds 200 with the whole image.
- [API-10h] A skull clip response carries `Cache-Control: private, max-age=2592000, immutable` and a strong `ETag`, a 304 included.
- [API-10i] A browser with a fresh uploaded image does not request that image from the server again.
- [API-11] `POST /c/{id}/signals` takes one signal: a JSON object whose `type` names a signal kind, with exactly the keys `type` plus that kind's keys; the only kind is `beckon`, whose key is `target` ([BECKON-2]). A body that is not a JSON object, or has a missing, non-string or unknown `type`, a missing key or an extra key, is rejected with `invalid_payload` and broadcasts nothing. (Umbrella ID over the envelope rules.)
- [API-12] On the public listener, a 404 response to a request that accepts HTML is the 404 error page ([UI-94]), served as `text/html`, instead of JSON. A request accepts HTML when its `Accept` header lists the media type `text/html`, in any letter case and with any parameters, at a quality other than 0; `*/*`, `text/*` and other media types do not count.
- [API-12b] On the public listener, a 500 response to a request that accepts HTML ([API-12]) is the 500 error page ([UI-94b]), served as `text/html`.
- [API-13] JSON the server sends, in a response body or in an event's data, writes each character of a string as its UTF-8 bytes, except `"`, `\`, the control characters U+0000 to U+001F and U+007F to U+009F, and the line and paragraph separators U+2028 and U+2029, which it escapes ([API-13b]).
- [API-13b] The server writes `"` and `\` as `\"` and `\\`, U+0008, U+0009, U+000A, U+000C and U+000D as `\b`, `\t`, `\n`, `\f` and `\r`, and every other character [API-13] escapes as `\u` and four hex digits.
- *(informative)* Members see the same text either way. The escapes beyond those JSON requires keep DEL, the C1 controls and the separators out of terminals and line-splitting tools that read a captured stream or a chamber's database, which stores ops and objects written the same way (ADR 0071). Members can no longer send them ([OPS-18], [OPS-18b], [CHAM-1k], [CHAM-4p]); text stored before can still hold them.
- [API-14] A write, a request whose method is neither `GET` nor `HEAD`, that carries a `Sec-Fetch-Site` header is refused with 403 `cross_origin` unless that header is `same-origin` or `none`, whatever its `Origin` header says.
- [API-14b] A write without a `Sec-Fetch-Site` header that carries an `Origin` header is refused with 403 `cross_origin` unless what follows the `Origin`'s `://` equals the request's `Host` header, ignoring letter case, or [API-14c] accepts it.
- [API-14c] With `public_base_url` set, a write without a `Sec-Fetch-Site` header whose `Origin` equals `public_base_url` up to the first `/` after its `://`, ignoring letter case, passes the origin check whatever its `Host` header says.
- [API-14d] A write without a `Sec-Fetch-Site` header whose `Origin` header is `null` is refused with 403 `cross_origin`.
- [API-14e] A write that carries neither a `Sec-Fetch-Site` nor an `Origin` header, as one sent from outside a browser does, passes the origin check.
- [API-14f] The origin check of [API-14] to [API-14e] comes before anything else the server judges about a write: a write it refuses gets 403 `cross_origin` whatever its path, chamber, session, declared type or body, so a path that does not exist, a chamber that does not exist ([CHAM-6c]) or a bad session ([CHAM-6]) does not change the answer.
- [API-14g] A write the origin check refuses applies, stores and broadcasts nothing.
- [API-15] `POST /chambers`, `POST /join`, `POST /c/{id}/join`, `POST /c/{id}/name`, `POST /c/{id}/ops` and `POST /c/{id}/signals` refuse a request whose `Content-Type` header is missing, or names a media type other than `application/json`, with 415 `unsupported_media_type`, and apply nothing; image uploads keep taking any declared type ([API-5]).
- [API-15b] [API-15] compares the media type ignoring letter case and parameters, so `Application/JSON; charset=utf-8` passes.
- [API-15c] On a route that needs a session, a missing or bad session ([CHAM-6]) is refused with 401 `invalid_session` before the declared type is judged.
- [API-15d] A declared type that [API-15] refuses gets 415 `unsupported_media_type` whatever the body holds, a body that is not JSON or one larger than its route allows ([MEM-1b]) included.
- *(informative)* `SameSite=Lax` ([CHAM-4b]) keeps the session cookie off requests from other sites, but a sibling subdomain, or another port of the same host, is the same site, so without [API-14] a page there could write to a chamber as any member who opened it. Page scripts cannot set `Sec-Fetch-Site` or `Origin`, so the check trusts them, and a write carrying neither comes from outside a browser, with no visitor's cookie. Browsers send `Sec-Fetch-Site` only to HTTPS and localhost (ADR 0066), so a plain-http server relies on `Origin`; behind a proxy that rewrites `Host`, browsers without `Sec-Fetch-Site` need `public_base_url` set. Requiring `application/json` ([API-15]) is a second layer: no page can send it to another origin without a CORS preflight, which the server never grants (ADR 0073).

*(informative — routes follow delivery contracts, not input types: `ops` carries ordered, persisted, undoable ops through the outbox; `signals` carries ephemeral member input, never sequenced, stored, retried or undone; `name` and `img` stay apart because one re-issues the session cookie and the other takes a binary body. See ADR 0058.)*

## UI — User interface

The spec defines screens, tools and interaction behaviors, not pixels.

*(informative — note appearance: notes read as warm parchment, with a light fill and dark ink. An open note page is a parchment slip of its own; its header controls use the popover buttons' dark panel, hairline border, face and hover, and its text field has no orange focus outline. This look is reviewed through screenshots.)*

### Screens

*(informative — wireframes)*

```
Join screen (also the "session expired" rejoin overlay):

+------------------------------------------+
|   Chamber: 7K3Q9Z2W                      |
|   Obol:  [________________]              |
|              [ Enter ]                   |
+------------------------------------------+

Chamber shell:

+----------------------------------------------------------------------+
| Cudgel VTT  The Sunken Vault ✎   3 connected                         |
+----------------------------------------------------------------------+
| [pan][select][room][hex][POI][note][line][frame][beckon][snap]            |
+----------------------------------------------------------------------+
|                         (infinite canvas)                            |
| [+]                                                                  |
| 100%                                                                 |
| [-]                                                                  |
+----------------------------------------------------------------------+

Selected-room popover (the inspector; a placing tool shows the same rows, titled `PLACING room`, without label and actions):

+--------------------------------+
| SELECTED room                  |
| beneath                        |
| shape  [rect ▾]                |
| size   w [ 40 ]  h [ 30 ]      |
| fill   [■] [default]           |
|        [■][■][■][■][■][■][■][■]|
|        [■][■][■][■][■][■][■][■]|
| label  [________________]      |
|--------------------------------|
| [front] [back]        [delete] |
+--------------------------------+
```

### Behaviors

- [UI-1] Tools, in toolbar order, are pan, select/move, room, hex, POI, note, line, frame, beckon and ruler.
- [UI-1b] The wheel zooms and a control resets the zoom to 100%, where one world unit is 4 CSS pixels, so a square ([OBJ-3]) is 40; a new view starts at 100% with integer screen offsets.
- [UI-1c] Space-drag, middle-drag and right-drag pan the view; a right press on the canvas opens no context menu.
- [UI-1d] Outside a text field and without Ctrl, Cmd or Alt, the keys `1`, `2`, `3`, `4`, `Q`, `W`, `E`, `R` and `A` choose the pan, select, room, hex, POI, note, line, frame and beckon tool, by key position rather than the character typed; the unmodified physical `KeyZ` chooses the ruler tool ([UI-98b]).
- [UI-1e] Each tool button with a key, and the `snap to grid` toggle ([UI-62b]), shows its key.
- [UI-2] Dragging a rectangle with the room tool, or with the POI tool set to `rect`, `ellipse` or `polygon`, emits one `add` on release.
- [UI-2b] The selected room, or `rect`, `ellipse` or `poly` POI, exposes typed `w/h` inputs, a shape picker and a fill color in its popover; a selected `point` POI exposes a shape picker and a fill color; a selected POI of any shape also exposes an icon picker ([UI-92]).
- [UI-2c] The shape picker offers `rect`, `ellipse` and `polygon` (`poly`) for rooms, and `point`, `rect`, `ellipse` and `polygon` for POIs; picking another shape for a `poly` room or POI drops its `points`.
- [UI-2d] Picking `polygon` for a `rect` or `ellipse` room, or for a `rect` or `ellipse` POI, gives it the `points` of its outline: a rect's four corners from top-left, an ellipse's 16 vertices evenly spaced by angle, clockwise from the top.
- [UI-2e] Picking another shape for a POI keeps its `icon`.
- [UI-92] The popover of one selected POI, of any shape, offers an icon picker: `none`, then the icons of [OBJ-15c] in that order, with the POI's `icon`, or `none` when it has none, shown as picked.
- [UI-92b] Picking another icon for a selected POI sends one `update` whose props carry that `icon`, or carry no `icon` for `none`.
- [UI-92c] Picking the icon a selected POI already shows sends no op.
- [UI-92d] A new POI has no `icon` unless one is chosen for the POI tool ([UI-33c], [UI-33d]).
- [UI-3] (tombstone) withdrawn: a line is drawn by dragging ([UI-16]); clicks draw polygons instead ([UI-27]).
- [UI-3b] (tombstone) withdrawn: a line is drawn by dragging ([UI-16]).
- [UI-4] With the note tool, a click places a note and opens its note page with the text field focused and the caret at the end ([UI-42]).
- [UI-4b] A note's text is sent as one `update` when its edit ends: when the note page's text field loses focus outside the page, when Esc is pressed in it ([UI-42d]), or when the selection is no longer that note alone.
- [UI-4d] Ending an edit with unchanged text emits no op.
- [UI-4c] Drag handles resize a note ([OBJ-9b]).
- [UI-5] Dropping an image file on the canvas shows an image placeholder at the drop, uploads the file, then emits one `add` referencing it ([UI-5c], [UI-5d]).
- [UI-5b] Ctrl/Cmd+V with an image on the system clipboard shows a placeholder at the last pointer position over the board, or at the center of the view when the pointer is not over the board, uploads the file, then emits one `add` referencing it; the placeholder has the box the image will have once its size is read ([UI-5d]), becomes the only selection when it first shows ([UI-24s]), and is unconfirmed work from the keypress ([UI-70c], [UI-74e]).
- [UI-5c] A dropped image shows a placeholder at the drop ([UI-5d]), which becomes the only selection when it first shows ([UI-24s]), and is unconfirmed work from the drop ([UI-70c], [UI-74e]).
- [UI-5d] An image placeholder is a client-only preview with the id the eventual `add` will carry and, once the image's size is read from the local file, the box the add will carry: sized per [OBJ-10b] and [UI-5k], and snapped and parented as a dropped or pasted image ([UI-8b], [UI-8e], [ROOM-3]); it sends no op until the upload succeeds.
- [UI-5e] Moving an image placeholder before its add op is issued moves it with the same snapping and parenting as an image ([UI-8b], [UI-8e], [ROOM-3]), and the add uses the placeholder's final box and id ([UI-24q]); the selection stays on that id ([UI-24k]).
- [UI-5f] (tombstone) withdrawn: Delete/Backspace on an image placeholder whose add op is not yet issued cancels its add ([UI-5h]).
- [UI-5g] If an image upload fails, is refused or is never answered, if edits are paused when its upload succeeds so its add is never sent ([SYNC-15]), or if its add op settles without applying, its placeholder goes, its unconfirmed units go ([UI-70c], [UI-74e]), and the selection returns to what the action replaced ([UI-24n]); the sync rules give the notice ([SYNC-14d], [SYNC-15]).
- [UI-5h] Delete/Backspace, or the popover's delete, on a selected image placeholder whose add op is not yet issued cancels the add: the placeholder goes, no op is sent, no notice shows, and nothing is added when its file read or upload would have finished; once the add op is issued, [UI-7b] applies.
- [UI-5i] Cancelling an image add ([UI-5h]) while its upload is under way aborts the upload request.
- [UI-5j] If an image's size cannot be read from its file, the image is not uploaded or added: its placeholder and unconfirmed unit go, the selection returns as [UI-24n] says, and the notice "That image could not be read." shows.
- [UI-5k] A JPEG or PNG whose EXIF orientation turns it a quarter turn has its width and height swapped for [OBJ-10b], so its placeholder's box is upright as the board draws the image.
- [UI-5l] Before an image placeholder's add op is issued, changing its label ([UI-29]), dragging its label ([UI-30]) or bringing it to the front or sending it to the back ([OBJ-4d]) sends no op and leaves no undo step of its own; its add op carries the change, also after its drop-point marker becomes its box ([UI-99h]).
- [UI-5m] Ctrl/Cmd+C copies the selected objects other than an image placeholder whose add op is not yet issued ([UI-34]); with only such placeholders selected, it leaves the clipboard unchanged and shows no notice ([UI-34c]).
- [UI-5n] Ctrl/Cmd+D duplicates the selected objects other than an image placeholder whose add op is not yet issued ([UI-48]); with only such placeholders selected, it sends no op and shows no notice.
- [UI-5o] A drop on the canvas, or a Ctrl/Cmd+V on the board with no copied objects to paste ([UI-34d]), that carries files but none declared as PNG, JPEG, WebP or GIF adds, uploads and counts nothing and shows the notice "Only PNG, JPEG, WebP and GIF images can be added."
- [UI-5p] A drop or image paste carrying several files adds only the first one declared as PNG, JPEG, WebP or GIF.
- [UI-5q] Until its add op is issued, an image placeholder's box goes where the image would go had it been added at its drop or keypress: a move, resize, polygon edit or delete of the room, hex or frame holding it, by any member, and this seat's group moves and drawn frames carry it, leave it in place, take it in, release it to the world or delete it as they would that image, and an action of this seat that is refused leaves it as if that action had not been made ([ROOM-5], [ROOM-6c], [ROOM-7b], [FRAME-4], [FRAME-5], [FRAME-7], [UI-37]). No op names it: its add op carries what these give it ([UI-5l]), and a delete that would take it cancels the add as [UI-5h] says, with no notice; this seat's delete cancels it as the delete is sent, and the add stays cancelled if the server refuses that delete ([UI-5s]). Three timings are exempt, where the add MAY differ from this or be refused: the upload succeeds while an action of this seat that changes the placeholder, or the room, hex or frame holding it, is unanswered; such an action's `update` is merged in the outbox ([SYNC-16c]); or one resync covers both such an action and another member's later delete of the container it put the placeholder in.
- [UI-5r] While edits are paused ([SYNC-15]), an edit that would change an image placeholder whose add op is not yet issued is refused whole with the paused notice and leaves the placeholder as it was, whether made on the placeholder itself ([UI-5e], [UI-5l], [UI-99g]), on a room, hex or frame holding it ([UI-5q]), or on a selection including it; cancelling the add is not such an edit ([UI-5s]).
- [UI-5s] Cancelling an image add whose add op is not yet issued ([UI-5h]) is not an edit: it works while edits are paused ([SYNC-15]) with no notice of its own, and a delete that also names other objects cancels such adds while the rest of it is refused with the paused notice.
- [UI-5t] Releasing a dragged or freshly drawn line end where [LINE-5] would attach it to an image placeholder whose add op is not yet issued is refused: no op is sent and no undo step is left, a freshly drawn line is not added, a dragged end goes back to where it was, the selection stays as it was, and a transient notice reads "The image is still uploading."; while edits are paused the paused notice shows instead ([SYNC-15d]). Once the image's add op is issued, an end released on it attaches to it as [LINE-5] says ([UI-24q], [SYNC-10]).
- [UI-6] (tombstone) withdrawn: doors are replaced by features ([UI-26]).
- [UI-6b] (tombstone) withdrawn: a feature is deleted like any object ([UI-7b]).
- [UI-6c] (tombstone) withdrawn: doors are replaced by features, which need no preview.
- [UI-7] A click selects an object, and shift-click on an unselected object adds it to the selection.
- [UI-7d] Shift-click on a selected object removes it from the selection.
- [UI-7c] A click hits the topmost object whose drawn outline contains the point; a point inside an object's box but outside its outline does not hit it, except a frame's interior with the select tool ([FRAME-11b]).
- [UI-68] A click or press with no handle under it, inside the drawn outline of an object that an end of a line is attached to, hits that object rather than the line where the point of the line's drawn path nearest to it is the line's drawn end at that object, even where the line is drawn above it.
- [UI-68b] A line drawn above an object that neither of its ends is attached to is hit where it passes over that object.
- [UI-68c] A press on an end handle of the one selected line grabs that end, even inside the drawn outline of the object the end is attached to ([UI-68]).
- [UI-7b] The Delete or Backspace key and the popover delete the selection, with one `delete` per object ([SYNC-12]).
- [UI-8] Grid snapping is a per-client preference: on by default, toggleable, not synced.
- [UI-8b] With snapping on, creating, moving and resizing any object other than a hex, Free line ends, and polygon vertices snap to square grid intersections, except as [UI-8c] says for POIs, [UI-8d] for images, and [UI-38c] for resized images. Line bends never snap. Hexes follow [HEX-7] and [HEX-8].
- [UI-8c] With snapping on, creating, moving and resizing a POI, and moving its polygon vertices, snap to the half-grid: the grid lines and the lines halfway between them. A moved POI snaps its top-left corner, except as [UI-8e] says.
- [UI-8d] With snapping on, creating and moving an image snap its top-left corner to the half-grid, except as [UI-8e] says.
- [UI-8e] With snapping on, a `rect` or `ellipse` POI or an image that is moved, pasted, duplicated or dropped as a file snaps its center to the half-grid, instead of its top-left corner, along each axis on which its size is less than one square. Along any other axis, and for a `poly` POI, its top-left corner snaps. Drawing, resizing and polygon vertices are unaffected.
- [UI-9] The chamber name is editable in the top bar, emitting a `meta` op.
- [UI-10] (tombstone) withdrawn: the board has no share panel; the chamber URL in the browser's address bar is the link to share ([CHAM-2]).
- [UI-10b] After creating a chamber, the obol is shown once, with a warning that it cannot be shown again. It cannot be retrieved from the system after this reveal ([CHAM-3c]); browser back or forward navigation within the same landing app visit may restore the already-revealed page state ([UI-10j], [UI-10k]).
- [UI-10c] A Copy button beside the shown obol puts exactly the obol on the clipboard.
- [UI-10d] A chamber created from the landing page, in either creation mode, is named `The {adjective} {place}` from built-in word lists, and any member can rename it later ([CHAM-7]).
- [UI-10e] After the Copy button puts the obol on the clipboard, its label reads `Copied!`.
- [UI-10f] The Copy button's label reads `Copy` again two seconds after the last successful copy.
- [UI-10g] The Copy button stays enabled while its label reads `Copied!`, and pressing it then copies the obol again ([UI-10c]).
- [UI-10h] A press of the Copy button whose clipboard write fails leaves its label reading `Copy`.
- [UI-10i] In the `free` creation mode, "Open a New Chamber" on the landing page creates the chamber at once, asking for nothing.
- [UI-10j] On the obol reveal in the landing app, a plain left click on the revealed chamber link transitions in place to that chamber's join page and pushes `GET /c/{id}/join` to the browser history, with no full page navigation. If the obol reveal was the previous history entry, browser back navigation restores that reveal in place ([UI-10b]). The revealed chamber link is an anchor whose `href` is the canonical `/c/{id}` URL; a modified click, opening in a new tab, or any other external navigation follows that URL through normal routing.
- [UI-10k] After creating a chamber, the landing app shows the obol reveal and pushes `GET /c/{id}/reveal` to browser history, with no full page navigation. Browser back from `/c/{id}/reveal` returns to `/` and shows the landing page before the obol reveal; browser forward to `/c/{id}/reveal` restores the obol reveal in place within the same landing app visit ([UI-10b]). A direct `GET /c/{id}/reveal` serves no obol ([CHAM-3c]) and follows [API-1].
- [UI-86] In the `danake` creation mode, "Open a New Chamber" replaces the join-or-open choice in the landing page's entry panel with a step headed "Pay the Ferryman", which holds a danake field and an "Open the Chamber" button, without leaving the page.
- [UI-86b] Opening the "Pay the Ferryman" step moves focus to its danake field.
- [UI-86c] "Open the Chamber" with the operator's danake shows the obol reveal of [UI-10b].
- [UI-86d] A refused danake shows "The ferryman does not take that coin." as an alert, and the step stays open.
- [UI-86e] Back or Escape on the "Pay the Ferryman" step returns to the join-or-open choice, with focus on "Open a New Chamber".
- [UI-11] Required states: join failure message, disconnected banner, resyncing indicator, and a transient notice for any rejected op. (Umbrella ID over the four states.)
- [UI-12] User-supplied text (chamber names, display names, labels, note text) renders as text and is never interpreted as HTML, in both server-rendered pages and the client; note text is interpreted only as [OBJ-9f] to [OBJ-9i] and [OBJ-9n] to [OBJ-9p] say, and labels only as [UI-93] says.
- [UI-13] For testing, the client exposes a read-only `window.__vtt` with `model` (objects and meta), `renderList` (objects in draw order, with every room and hex before objects in the layer above, each with world `center` and `corners` clockwise from the unrotated top-left; rooms, hexes and `rect` and `poly` POIs include `outline` as world `{x, y}` vertices per [ROOM-10b] and [ROOM-10f], or for an ellipse, no vertices and `radii` `{x, y}` around `center`; a `point` POI's `center` is its point; a POI with an `icon` includes `icon` as `{shape, x, y, size}`: the icon's name, the world point it is centered on, and its drawn width in world units; rooms, hexes, frames, POIs, lines and images with a non-empty label include the drawn `label` as `{text, x, y, size, width, height, lines}`, centered on a world position at the block's center, with `size` its plain body size, `text` its drawn lines joined by `\n`, a rule contributing an empty line, and each entry in `lines` `{text, x, y, size, width}` at the line's center, plus `heading: true` and `level`, 1 for `# ` or 2 for `## `, on a heading line, `rule: true` on a rule line, and `bold` as `[from, to]` character ranges of the drawn text, end exclusive, on a line with bold text; lines include their resolved `ends` and the drawn `path` as world `{x, y}` vertices sampled along their curve, passing through each bend, and being exactly the two drawn end points for a line without bends; a line with the `double` decoration includes `rails`, two lists of world `{x, y}` vertices, one drawn on each side of its path; a line with the `crossed` decoration includes `ticks`, two segments each `[{x, y}, {x, y}]` in world coordinates, the one nearer the first end first; a line without that decoration has no `rails` or no `ticks`; notes include `lines`, the available `textWidth` and `textHeight`, and `clipped`, each line `{text, width, height}` with `text` the drawn text without markers, plus `heading: true` and `level`, 1 for `# ` or 2 for `## `, on a heading line, `centered: true` and `offset`, the distance from the text's left edge to the start of the drawn line in the units of `width`, on a centered line, `rule: true` on a rule line, and `bold` as `[from, to]` character ranges of the drawn text, end exclusive, on a line with bold text), `worldToScreen(x, y)`, `notices` (every transient notice except playful notices), `presenceNotices` (the shown playful notices of [PRES-8] to [PRES-8c], [SKULL-10] to [SKULL-14] and [BECKON-9] to [BECKON-9c], each `{name, text}` with `name` the member's display name; presence entries also carry `status` `join`, `leave` or `rename`; beckon entries carry `status` `beckon` and `own`, true for the acting seat's confirmation), `beckons` (the lit beckon targets, each `{name, id, x, y, w, h, own}` with the sent world box, `id` `null` for a point and for an id treated as a point ([BECKON-10c]), whose box is then the sent box's centre with `w` and `h` 0, and `own` true for the acting seat's own light), `undoDepth`, `redoDepth`, `selection`, `tool`, `view` (`{x, y, zoom}`), `snapping`, `handles` (the world `{x, y}` of each handle drawn for the one selected object, empty unless exactly one object is selected), `drawing` (the vertices of the polygon being drawn as world `{x, y}`, or `null`), and `sizeReadout` (the shown size readout as `{text, x, y}` with a world position, or `null`), and `unconfirmed` (`{count, changed, deleting}`: the number of unconfirmed ops the chip counts, and the ids of the objects marked changed and marked deleting).
- [UI-13b] For testing, an `ellipse` POI's entry in `window.__vtt.renderList` has an empty `outline` and `radii` `{x, y}` of half its `w` and `h` around its `center` ([UI-13]).
- [UI-13c] The testing view exposes the guide used for the board paint as `grid`: `{kind: "square", period}` or `{kind: "hex", orientation, size}`.
- [UI-13d] For testing, the `window.__vtt.renderList` entry of an image placeholder shown as a drop-point marker has `marker` `{x, y, pulsing}`, the world point it marks ([UI-99c]) and whether it is drawn pulsing ([UI-99l]), and `corners` that are the square it is drawn as ([UI-99d]).
- [UI-13e] For testing, a frame's `window.__vtt.renderList` entry has `legend` while its legend is drawn: the drawn entries in order, each `{cell, text}` with `cell` `square` or `hex` and `text` the scale (`{cell: "square", text: "1.5 m"}`); it has no `legend` otherwise. `window.__vtt.ruler` is the measurement under way as `{from, to, text, step}`, with `from` and `to` world points, `text` the shown distance and `step` the shown step line as `{cell, text}` or `null`; it is `null` with no measurement.
- [UI-14] Entering the board under a lost-soul name ([CHAM-4f]) prompts for a display name unless the browser remembers one; dismissing the prompt keeps the current name.
- [UI-14b] Entering the board under a lost-soul name applies the display name last chosen in the same browser, in any chamber, without a prompt; if that name is taken ([CHAM-5c]), the board prompts instead.
- [UI-14d] A name refused as taken shows a message in the name prompt, which stays open.
- [UI-14c] A member can change their display name from the board at any time.
- [UI-14e] (tombstone) withdrawn: a newcomer's remembered name stays applied by the board after they are announced ([UI-14b]), so other members see a lost soul arrive and then a rename ([PRES-8c]).
- [UI-15] The client draws each room with the outline of its `shape` prop ([ROOM-10b]), filled with its `color`; an ellipse is inscribed in its `w × h` box.
- [UI-15b] The client draws a room's whole `label` block centered on the centroid of its outline's area, or on the center of its box when that centroid lies outside the outline.
- [UI-15c] The client draws an image object's file stretched to the object's box and rotated with it ([OBJ-5]).
- [UI-16] With the line tool, dragging emits one `add` of a line whose ends are where the stroke starts and ends, each end attached or Free per [LINE-5], with bends fitted to the stroke ([UI-16c], [UI-16d]).
- [UI-16b] (tombstone) withdrawn: lines have no `manual` route.
- [UI-16c] A line-tool stroke whose every point lies within 8 screen pixels of the straight segment between its first and last points gives a line with no bends.
- [UI-16d] Any other line-tool stroke gives a line with bends whose drawn curve passes within 8 screen pixels of every point of the stroke, except where its ends snap or attach.
- [UI-16e] A line-tool stroke whose two ends resolve to the same end, Free at one point or attached to one object, adds nothing.
- [UI-17] The client draws a line as a centripetal Catmull-Rom curve through its first end, its bends in order, and its last end, with each end's missing neighbour mirrored through that end; the curve is derived on every render and never stored, and an Attached end resolves to its object's center.
- [UI-17b] (tombstone) withdrawn: lines have no elbow route; a line bends through its bends ([UI-17]).
- [UI-17c] (tombstone) withdrawn: lines have no elbow route ([UI-17]).
- [UI-17d] A line without bends is drawn as one straight segment between its ends.
- [UI-17e] The drawn path of a line stops where it first leaves each attached object's drawn outline, so it touches the outline rather than reaching the center.
- [UI-18] (tombstone) withdrawn: lines have no route; the popover offers weight, dash and color ([UI-56], [UI-57], [UI-58]).
- [UI-18b] (tombstone) withdrawn: lines have no `manual` route.
- [UI-19] (tombstone) withdrawn: labels are edited in the popover ([UI-29]).
- [UI-20] (tombstone) withdrawn: labels are edited in the popover ([UI-29]).
- [UI-21] (tombstone) withdrawn: features carry free-text labels and no numbers, so nearby features are not told apart automatically.
- [UI-21b] (tombstone) withdrawn: see [UI-21].
- [UI-22] The client keeps at most 16 distinct swatch colors for lines and frames and 16 for rooms, hexes and POIs ([UI-22e]), compared ignoring case.
- [UI-22b] A swatch row under every color input shows the swatch colors in two rows of eight, and clicking a swatch commits its color as the input would.
- [UI-22c] Colors committed through a color input are kept per chamber in the browser's `localStorage`, keyed by chamber id, so they survive a reload and do not appear in other chambers; committing a color already in the swatch row, preset or not, stores nothing ([UI-47b]).
- [UI-22e] Colors committed for lines and frames are kept apart from those committed for rooms, hexes and POIs: each swatch row shows only the committed colors of its own group.
- [UI-22d] Every swatch row begins with a `default color` swatch, kept apart from the swatch colors, showing the default color of the kind whose color the row sets, the selected object's or the active tool's ([UI-33]); clicking it commits that color as any swatch does.
- [UI-23] (tombstone) withdrawn: the paintbrush tool is gone; object colors and props are edited in each object's popover or page.
- [UI-23b] (tombstone) withdrawn: style pickup and application are gone with the paintbrush tool ([UI-23]).
- [UI-23c] (tombstone) withdrawn: no picked-up style remains to drop ([UI-23]).
- [UI-24] (tombstone) withdrawn: placing returns to the select tool ([UI-24g]) unless the tool is kept ([UI-24i]).
- [UI-24b] An object this seat places becomes the only selection when the placing action is made ([UI-24k], [UI-24n]); for an image the selection holds the placeholder's id from when it first shows ([UI-24s]); a placed note's note page takes the focus, with the caret at the end ([UI-4]).
- [UI-24c] With the room tool, a click on an object without a drag selects it and adds nothing, unless a polygon is being drawn ([UI-27c]).
- [UI-24d] With the note tool, a click on a note selects it and adds nothing; a click anywhere else, including inside a room, still places a note.
- [UI-24e] With the line or frame tool, a click without a drag adds nothing; a click on an object selects that object.
- [UI-24f] With the room, hex, frame, note, line or POI tool, a shift-click on an object that a click would select adds it to or removes it from the selection ([UI-7], [UI-7d]).
- [UI-24g] After the room, hex, frame, line, note or POI tool places an object, the select tool becomes active. A finished polygon counts as placed; an abandoned one, or a gesture that adds nothing, leaves the tool active.
- [UI-24h] When a click with the room, hex, frame, note, line or POI tool selects an object ([UI-24c] to [UI-24e]), the select tool becomes active.
- [UI-24i] (tombstone) withdrawn: the `keep tool` toggle is replaced by holding Shift ([UI-24j]).
- [UI-24j] A placement or selection made with Shift held keeps the active tool, so [UI-24g] and [UI-24h] do not apply to it; a shift-click on an object still changes the selection ([UI-24f]).
- [UI-24k] A placing action selects its added objects as the only selection at the moment of the action, before the op's answer or any `add` event arrives ([UI-24l]); a placing action is a tool placement, a paste, a duplicate, an image drop or an image paste, and an image drop or paste selects when its placeholder first shows instead ([UI-24s]).
- [UI-24l] Neither the answer to this seat's op nor any event, including an `add` event, changes this seat's selection; only [UI-24n] restores a selection when an added object goes away ([UI-24k]).
- [UI-24m] An object another member adds never becomes this seat's selection.
- [UI-24n] When objects selected by a placing action are refused, never sent, undone, deleted, or fail their file read or upload before this seat selects again, the selection returns to what that action replaced ([UI-24k], [UI-5g], [UI-5j]); a later selection by this seat supersedes the restore.
- [UI-24o] Undo and redo never select the objects they add.
- [UI-24p] A placing action shows its added objects on the board before their `add` event arrives ([UI-71]); an image shows its placeholder once its size is read, or as a drop-point marker while it is not ([UI-5d], [UI-99]); an undo or redo add is shown only when echoed.
- [UI-24q] Once an image's add op is issued, its placeholder becomes the image's preview with the same id; edits after issue send ordinary `update` ops and leave the add op unchanged ([UI-38], [SYNC-12]).
- [UI-24r] A later placing action takes the selection at its own moment even while an earlier action's op is still unanswered, so a run of placements never moves the selection back to an earlier one ([UI-24k], [UI-24l]).
- [UI-24s] An image drop or paste makes its placeholder the only selection when that placeholder first shows, as its box or as its drop-point marker ([UI-5d], [UI-99]), unless, since that drop or keypress, the member has changed the selection or begun another placing action, a later image drop or paste counting from its own drop or keypress even before it shows. A change the member did not make does not count: another image placeholder taking the selection as it first shows, a restore under [UI-24n], or a selected object leaving the board.
- [UI-25] While a room, hex, POI or frame is being drawn with its tool, the client shows a size readout next to it.
- [UI-25b] While a room, hex, POI, frame, note or image is being resized with its handles, the client shows a size readout next to it.
- [UI-25c] The size readout reads `<w> × <h> <unit>` as [SCALE-16] to [SCALE-19] say, each rounded to the nearest shown amount ([SCALE-10]), after any grid snapping (`4 × 3 sq`).
- [UI-25d] The size readout disappears when the gesture ends; it is never stored or sent.
- [UI-26] With the POI tool set to `rect` or `ellipse`, a click places a POI of that shape and the tool's size ([UI-33b], [UI-33g]), centered on the click, or on the nearest half-grid intersection with snapping on ([UI-8c]), and parented per [ROOM-3].
- [UI-26h] With the POI tool set to `point`, a click places a `point` POI at the click, or at the nearest half-grid intersection with snapping on ([UI-8c]), parented per [ROOM-3].
- [UI-26b] With the POI tool, a click on a POI selects it and adds nothing; a click anywhere else, including inside a room, still places a POI or, set to `polygon`, starts one ([UI-27]).
- [UI-26c] With snapping on, a `point`, `rect` or `ellipse` POI placed or dropped with its unsnapped center within 0.4 of a square of a room's drawn outline is centered on that outline instead of snapping per [UI-8c]. The nearest outline wins; on a tie, a room whose outline contains the unsnapped center, then the topmost room.
- [UI-26d] A POI snapped to an outline is centered on the point of that outline nearest the half-grid intersection nearest its unsnapped center, so on a grid-aligned wall it lands on a grid or half-grid line.
- [UI-26e] Only rooms' outlines snap POIs; the outlines of POIs and other objects do not, and a `poly` POI snaps only per [UI-8c].
- [UI-26f] While a POI is dragged with snapping on, it is shown where it would drop, on a room's outline per [UI-26c] and [UI-26d]; it is reparented only when dropped ([ROOM-3]).
- [UI-26g] A POI snapped to a room's outline is parented to that room, even where a smaller room also contains the point it lands on ([ROOM-3b]); any other POI is parented per [ROOM-3].
- [UI-27] With the room tool set to `polygon`, a click on empty board, or with the POI tool set to `polygon`, a click anywhere but on a POI, starts a polygon: that click and each later one add a vertex.
- [UI-27b] Clicking the first vertex, double-clicking, or pressing Enter finishes the polygon as one `add` of a `poly` room or POI whose box fits its vertices; a polygon with fewer than 3 vertices adds nothing.
- [UI-27c] While a polygon is being drawn, a click on an object adds a vertex there instead of selecting it.
- [UI-27d] Esc, unless it closes the roster ([PRES-2d]) or the Chamber scale panel ([SCALE-32]), or choosing another tool abandons the polygon being drawn, adding nothing.
- [UI-28] Dragging a vertex handle of the one selected `poly` room or POI moves that vertex, emitting one `update` of its `x`, `y`, `w`, `h` and `props` with the box refitted to its vertices; when the refit moves a room's anchor, its children's offsets join that update in one batch ([ROOM-7b]).
- [UI-28b] Dragging the handle at the middle of an edge of the one selected `poly` room or POI inserts a vertex there and moves it, emitting one `update`; when that moves a room's anchor, its children's offsets join it in one batch ([ROOM-7b]).
- [UI-28c] Double-clicking a vertex handle removes that vertex, emitting one `update`; when that moves a room's anchor, its children's offsets join it in one batch ([ROOM-7b]); a polygon with 3 vertices keeps them all.
- [UI-28d] The one selected `poly` room or POI with 64 vertices ([OBJ-16]) shows no edge handles; its vertex handles stay.
- [UI-29] The popover of one selected room, hex, frame, POI, line or image offers a label field; a changed label is sent as one `update`, except on an image placeholder whose add op is not yet issued ([UI-5l]).
- [UI-30] Dragging any part of the drawn label block of the one selected object moves only the label, emitting one `update` that sets `label_at` ([OBJ-17]), except on an image placeholder whose add op is not yet issued ([UI-5l]).
- [UI-30b] A drag that starts on the label of an object that is not selected moves the object.
- [UI-30c] A dragged label does not snap to the grid.
- [UI-31] The client draws a `rect` or `poly` POI with its outline ([ROOM-10b]), an `ellipse` POI as an ellipse inscribed in its `w × h` box, and a `point` POI without an `icon` as a dot of fixed on-screen size, each filled with its `color`, and its `label` block centered horizontally just below its box, its dot or its icon ([UI-31j]), with the block's top where a single-line label's top is.
- [UI-31d] A `point` POI's drawn outline, for hits ([UI-7c]), line ends ([LINE-5]) and clipped line paths ([UI-17e]), is its dot, or with an `icon`, the circle around that icon, which is larger than the dot.
- [UI-31e] Picking `point` for a selected POI collapses it to the center of its box; picking `rect`, `ellipse` or `polygon` for a `point` POI gives it a box half a square on a side centered on its point.
- [UI-31f] A `rect`, `ellipse` or `poly` POI with an `icon` is drawn with that icon over its fill, as a silhouette in the ink of its label.
- [UI-31g] A `rect`, `ellipse` or `poly` POI's icon is centered on the centroid of its outline's area, or on the center of its box when that centroid lies outside the outline, as a room's label is ([UI-15b]).
- [UI-31h] A `rect`, `ellipse` or `poly` POI's icon is narrower than its box's shorter side and grows with that side up to a cap, one world width for every POI.
- [UI-31i] A `rect`, `ellipse` or `poly` POI's icon keeps its world size at every zoom, so it scales with the board as its label does.
- [UI-31j] A `point` POI with an `icon` is drawn as that icon in place of its dot, filled with its `color`.
- [UI-31k] A `point` POI's icon keeps one on-screen size at every zoom.
- [UI-31b] The client draws a line's `label` block centered on the middle of its drawn path, by length. A multi-line block sits over a paper patch that hides the path behind it; a single-line label has no such patch.
- [UI-31c] A label with `label_at` is drawn offset by `(dx, dy)` world units from its default position.
- [UI-32] The board's top bar shows the product's wordmark, which links to the landing page.
- [UI-32b] The product's wordmark on the landing page, before and after the obol reveal, on a chamber's join page, and on the error pages ([UI-94], [UI-94b]) links to the landing page.
- [UI-33] While the room, hex, frame, POI or line tool is active, the popover shows that tool's options in place of the selection's properties, whether or not anything is selected.
- [UI-33b] The tool options are a shape picker and a fill color for the room tool, and a shape picker, an icon picker ([UI-92]) and a fill color for the POI tool, each with a size (`w`, `h`) while the room tool is set to `rect` or `ellipse` or the POI tool to `rect` or `ellipse`; a weight picker, a dash picker, the `double` and `crossed` checkboxes ([UI-79]) and a color for the line tool; and a color, a weight picker and a dash picker for the frame tool; they offer no label, reordering or delete.
- [UI-33c] Each object a tool places takes the options chosen for that tool, except that a dragged room, POI or hex takes the dragged size ([UI-2], [HEX-11]) and a polygon the box that fits its vertices ([UI-27b]).
- [UI-33d] A tool's options start at its kind's defaults and hold until changed or the page is reloaded; they are never sent or stored, and editing a selected object's properties does not change them.
- [UI-33e] Choosing a tool option sends no op.
- [UI-33f] With `polygon` chosen for the room or POI tool, a dragged rectangle places a `poly` through the four corners of its box.
- [UI-33g] A room or POI tool's size reads as [SCALE-20] says. Its default is 40 by 30 world units for the room tool, `4` by `3` with no scale set, and 5 by 5 for the POI tool, `0.5` by `0.5`; a typed size holds as [UI-33d] says.
- [UI-33h] A tool size that is not a positive number is refused without a notice, and the field shows the tool's size again.
- [UI-100] A tool option typed in the popover and not yet committed when the member chooses another tool is committed to the tool it was typed for.
- [UI-100b] A size, scale or label typed in the popover of a selected object and not yet committed when the member chooses another tool is committed to that object as one `update`, as leaving the field would.
- [UI-34] Ctrl/Cmd+C with one or more objects selected copies a snapshot of the selected objects as they are then to the system clipboard, replacing what the clipboard held; copying sends no op.
- [UI-34b] (tombstone) withdrawn: the copy lives on the system clipboard, so a reload keeps it ([UI-34m]).
- [UI-34c] Ctrl/Cmd+C with nothing selected leaves the clipboard unchanged.
- [UI-34d] Ctrl/Cmd+V adds each copied object as a new object with a new id and the copy's kind, size, rotation and props, keeping their arrangement, with the center of the box bounding the copied objects on the last pointer position over the board; a line is bounded by its ends.
- [UI-34e] A pasted object lands as a dropped one does: snapped per [UI-8b], [UI-26c] and [HEX-10], and parented per [ROOM-3]. Several pasted objects land as a group move drops them ([UI-37c], [UI-37d], [UI-37f]), with the first root in the copy's stored order as the dragged one, not the first object in the order of the paste's adds.
- [UI-34f] When the pointer is not over the board, the paste lands one square right of and below the copied objects, except per [HEX-10].
- [UI-34g] Ctrl/Cmd+V with neither a copied object nor an image on the clipboard sends no op.
- [UI-34h] The pasted objects become the only selection when the paste is made ([UI-24k], [UI-24n]), except children pasted with their room, hex or frame ([UI-34i]).
- [UI-34i] A copied room, hex or frame carries its children as they were when copied, and a frame its rooms' and hexes' children too; pasting adds the container, then each child under the new container at its copied relative position, a frame's rooms and hexes before their own children.
- [UI-34j] A pasted line end that was Attached, when copied, to an object outside the copy is Free at that object's world center at copy time, moved with the line.
- [UI-34k] One paste is one undo step ([UNDO-3]), and each paste of the same copy adds new objects.
- [UI-34l] During text entry, Ctrl/Cmd+C and Ctrl/Cmd+V act on the text, never on the board.
- [UI-34m] Ctrl/Cmd+V pastes whatever was copied last, an object or an image: the copy is never sent or stored by the server, and it outlasts a reload.
- [UI-34n] A copy pastes into any chamber, except that a copy holding an image, among its objects or below a copied room, hex or frame, pasted in a chamber other than the one it was copied from sends no op and shows a transient notice.
- [UI-34o] A pasted line end that was Attached, when copied, to an object in the copy, descendants of copied containers included, is attached to that object's pasted copy.
- [UI-34p] A selected object whose room, hex or frame, or whose room's or hex's frame, is also selected is copied only as that container's descendant. Removing a descendant from the copied roots leaves the other candidates in selection order; its ancestor does not take its place. In the copy, lines follow the other objects to preserve attachments ([UI-34o]).
- [UI-35] A help button in the top bar opens a dialog that lists the keyboard shortcuts and explains that dropping an image file on the canvas or pasting an image adds it to the board ([UI-5], [UI-5b]); Esc or its close button dismisses it.
- [UI-35b] The help lists the tool keys ([UI-1d]), `X` to toggle snap to grid ([UI-62b]), Space-, middle- and right-drag to pan and the wheel to zoom ([UI-1b], [UI-1c]), Delete or Backspace to delete, Shift held to keep the tool ([UI-24j]), Enter and Esc to finish and abandon a polygon, Enter to open the selected note's page ([UI-42c]) and Esc to finish editing it ([UI-42d]) or clear the selection when the board handles the key ([UI-97]), Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z to undo and redo ([UNDO-13]), Ctrl/Cmd+C and Ctrl/Cmd+V to copy and paste ([UI-34], [UI-34d]), and Ctrl/Cmd+D to duplicate ([UI-48]).
- [UI-36] With the select tool, a drag that starts where a click would hit no object ([UI-7c]), or would hit an unselected frame only through its interior ([FRAME-11b]), selects exactly the objects whose drawn outline, or a line's drawn path, lies wholly inside the dragged rectangle.
- [UI-36b] Such a drag with Shift held adds those objects to the selection.
- [UI-37] Dragging a selected object moves every selected object by the offset the dragged object moves.
- [UI-37b] Dragging an object that is not selected moves only that object and makes it the only selection.
- [UI-37c] In a group move, the dragged object snaps to the grid as it would if moved alone ([UI-8b], [UI-8c], [HEX-7]), and the others keep their offsets from it.
- [UI-37d] No object in a group move snaps to a room's outline ([UI-26c]).
- [UI-37e] An object that follows another moved object gets no patch of its own: a child whose room, hex or frame, or whose room's or hex's frame, is in the moved selection ([ROOM-5], [FRAME-5]), and a line with no Free end and no bends ([LINE-3b]).
- [UI-37f] When a group move drops, each object it patches is parented per [ROOM-3] where it lands, with every moved room, hex and frame at its new position.
- [UI-37g] Moving a line moves its bends with it: by the same distance as its Free ends, or by the pointer's travel, unsnapped, when it has no Free end.
- [UI-38] Dragging a resize handle of an image keeps the aspect ratio of its file, `natural_w : natural_h`, with the opposite corner in place: of the two sizes with that ratio whose width or whose height reaches the pointer, the image takes the larger.
- [UI-38b] An image whose box has lost its file's aspect ratio takes that ratio again when resized with its handles.
- [UI-38c] With snapping on, an image resize snaps the moving edge of the image's longer side, or of its width when the file is square, to the half-grid ([UI-8d]); the other side follows the ratio and may lie off the grid.
- [UI-39] The client draws an image's `label` block centered horizontally just below the upright box bounding its drawn, rotated outline, with the block's top where a single-line label's top is, and never rotates the label with the image.
- [UI-40] (tombstone) withdrawn: a note's text is edited in its popover ([UI-42]).
- [UI-40b] (tombstone) withdrawn: a note's text is edited in its popover ([UI-42]).
- [UI-40c] (tombstone) withdrawn: a note's text is edited in its popover ([UI-42]).
- [UI-40d] (tombstone) withdrawn: a note's text is edited in its popover ([UI-42]).
- [UI-40e] (tombstone) withdrawn: a note's text is edited in its popover ([UI-42]).
- [UI-40f] (tombstone) withdrawn: a note's text is edited in its popover ([UI-42]).
- [UI-40g] (tombstone) withdrawn: a note's text is edited in its popover ([UI-42]).
- [UI-41] The header of an open note page offers a `wrap` checkbox, which changes the note's `wrap` with one `update`.
- [UI-41b] The note tool places notes with `wrap` on.
- [UI-42] A double-click on a note opens a note page while the board keeps drawing the note, which stays selected.
- [UI-42b] Selecting a note alone leaves keyboard focus on the board and opens no note page; a double-click ([UI-42]), placing the note ([UI-4]) or Enter ([UI-42c]) opens the page and focuses its text field.
- [UI-42c] Enter, with one note selected and no polygon being drawn, opens that note's page with the text field focused and the caret at the end.
- [UI-42d] Esc in a note page's text field ends the edit ([UI-4b]), closes the page and returns keyboard focus to the board; the note stays selected.
- [UI-42e] While a note's text edit is active, other members' changes to the note's text leave the page's field unchanged, and ending the edit sends the field's text, which wins last-write-wins ([OPS-9b]).
- [UI-42f] (tombstone) withdrawn: the page has no unfocused viewing state; header interactions keep the edit active and every other blur closes the page.
- [UI-42g] When the note is deleted while its text is being edited, the edit ends, the page closes and sends nothing.
- [UI-41c] The popover of one selected note offers no `wrap` checkbox.
- [UI-46] The note page opens near the note it belongs to, clamped inside the viewport below the bars.
- [UI-46b] The note page's size is independent of the note's `w`, `h` and the board zoom.
- [UI-46c] The note page's text field scrolls on its own when the source is longer than the field.
- [UI-46d] The note page's header holds the `wrap` checkbox ([UI-41]) and a close button at its right.
- [UI-46e] The close button ends the edit ([UI-4b]), closes the note page and leaves the note selected.
- [UI-46f] Blur outside the note page, Esc ([UI-42d]) or the close button ([UI-46e]) ends the edit and closes the page; an interaction inside the page header neither ends the edit nor closes the page.
- [UI-46g] The popover of one selected note holds front, back and delete buttons and no text field.
- [UI-46h] A double-click on a drawn note puts the caret at the source position under the clicked point.
- [UI-46i] The caret position accounts for headings of both levels, centered lines, bold markers, tab stops and wrapped lines.
- [UI-46j] The note page's header has no title.
- [UI-46k] The note page holds the note's source text in a Courier Prime monospace text field.
- [UI-46l] The page's text field wraps when the note's `wrap` is on and scrolls sideways when it is off.
- [UI-46m] At the note's default font size, the note page's text field shows about 25 lines of source without vertical scrolling.
- [UI-46n] Activating the `wrap` checkbox through its visible label while the note page's text field has the focus leaves that field focused with its text unchanged and changes the note's `wrap` with one `update` ([UI-41], [UI-46f]).
- [UI-46o] The note page's text field renders at the note's `size`, with a minimum of 14.
- [UI-46p] While the note page is open, a legend at its foot, below its text field, lists the note markup as a member types it: `# Heading`, `## Smaller`, `**bold**`, `---`, `->center<-` and `\**kept**`, in that order and nothing else ([OBJ-9f] to [OBJ-9i], [OBJ-9n]).
- [UI-46q] A click, double-click or press on the note page's legend neither ends the edit nor closes the page, and leaves the field's text, focus and caret as they were.
- [UI-43] The default color of a note is #f2e3bd.
- [UI-45] The client draws the active guide ([HEX-5]) after all room and hex fills and before every other painted object.
- [UI-47] The swatch row of a room, hex or POI starts with these 16 pastel colors in this order: #f3cdcd, #edbbbb, #e7acac, #e09e9e, #cdddf3, #bbcfed, #acc5e7, #9ebae0, #f3edcd, #ede4bb, #e7ddac, #e0d59e, #e4cdf3, #d8bbed, #ceace7, #c59ee0.
- [UI-47b] Committing a color already in the swatch row leaves its colors and their order unchanged.
- [UI-47c] Committing a color absent from the swatch row puts it first, dropping the last color when the row already holds 16.
- [UI-47d] The pastel colors and line inks are client constants shown in every chamber, including one whose `localStorage` holds no colors.
- [UI-47e] The swatch row of a line or a frame starts with these 16 inks in this order: #171310, #2e2822, #6b5b45, #8a7a63, #5e2219, #8c3a2e, #a8553f, #a87a2c, #26323d, #3d5a80, #4f6470, #6f8796, #3b4a28, #5b6b3e, #7a8a55, #5e4a6e.
- [UI-48] Ctrl/Cmd+D with one or more objects selected duplicates the selection: it adds each selected object as a new object with a new id and the copy's kind, size, rotation and props, keeping their arrangement, as a paste adds a copied object ([UI-34d]); a selected room, hex or frame carries its children ([UI-34i]) and a line keeps an end attached to an object in the selection ([UI-34o], [UI-34p]). With nothing selected it sends no op ([UI-34c]).
- [UI-48b] Duplicate takes its copy from the current selection: it neither reads nor changes the system clipboard, and a later Ctrl/Cmd+V still pastes whatever was copied last ([UI-34m]).
- [UI-48c] The duplicate lands one square right of and below the originals ([UI-34f]); it uses no pointer position, and a snapped hex lead follows [HEX-10].
- [UI-48d] A duplicate lands as a paste does: snapped per [UI-8b], [UI-26c] and [HEX-10], parented per [ROOM-3], and, for several objects, as a group move drops them ([UI-37c], [UI-37d], [UI-37f]), with the first root in the copy's order as the dragged one ([UI-34e], [UI-34p]).
- [UI-48e] Only the duplicated roots become the selection when the duplicate is made ([UI-24k], [UI-24n]); descendants duplicated with their room, hex or frame are not selected ([UI-34h], [UI-34i]).
- [UI-48f] One duplicate is one undo step ([UNDO-3]), and each duplicate of the same selection adds new objects ([UI-34k]).
- [UI-48g] During text entry Ctrl/Cmd+D acts on the text, never on the board ([UI-34l]).
- [UI-49] (tombstone) withdrawn: the grid period field is gone ([OBJ-3]), and snapping is a lone checkbox ([UI-62]).
- [UI-49b] (tombstone) withdrawn: the `grid` group is gone ([UI-62]).
- [UI-50] The top bar places the rename button beside the roster count, immediately to its left in the same row with no other top-bar control or stretched gap between them.
- [UI-51] The top bar's controls are the chamber name field, the scale button ([SCALE-25]), the help button, the rename button, the roster count and the skull button. (Umbrella ID over the top-bar control set.)
- [UI-52] (tombstone) withdrawn: reset zoom left the tool bar for the zoom group ([UI-88b], [UI-88c]).
- [UI-53] Dragging a bend handle of the one selected line moves that bend, emitting one `update` of its `props`.
- [UI-54] Dragging the handle at the middle of the drawn part of a span of the one selected line inserts a bend there and moves it, emitting one `update`; a line with 32 bends shows no such handles.
- [UI-55] Double-clicking a bend handle removes that bend, emitting one `update`.
- [UI-56] The popover of a selected line offers a weight picker (hair, fine, bold), which changes the line's `weight` with one `update`.
- [UI-57] The popover of a selected line offers a dash picker (solid, dashed, dotted), which changes the line's `dash` with one `update`.
- [UI-58] The popover of a selected line offers a color input with its swatch row ([UI-22b], [UI-22d]); a committed color is sent as one `update`.
- [UI-59] A new line's defaults are weight `fine`, dash `solid`, no decorations, and color #4a4036.
- [UI-79] The popover of a selected line offers a `double` and a `crossed` checkbox, each showing whether the line has that decoration and changing the line's `decorations` with one `update`.
- [UI-60] With the room tool set to `rect` or `ellipse`, a click on empty board places a room of the tool's shape and size, centered on the click; with snapping on, its top-left corner is then snapped to the nearest grid intersection ([UI-8b]), keeping its size, so its far corner may fall between grid lines.
- [UI-61] The popover is titled with what it edits: `placing <kind>` while a placing tool is active ([UI-33]), `selected <kind>` for one selected object, `selected <n> <kinds>` for several objects of one kind, and `selected <n> objects` otherwise; kinds are named `room`, `hex`, `frame`, `POI`, `line`, `note` and `image`, and their plurals add `s`.
- [UI-85] Under its title, the popover names where its subject is drawn: `beneath` for a room or hex, and `atop` for a POI, note, line, image or frame ([ROOM-8], [ROOM-8b]). It shows for one selected object, for several selected objects that share one layer, and for the active placing tool instead of the selection ([UI-33]).
- [UI-85b] A selection spanning both layers shows no such line under the popover's title.
- [UI-85c] The line's tooltip is `drawn beneath every POI, note, line, image and frame` under `beneath`, and `drawn atop every room and hex` under `atop`.
- [UI-62] Right after the tool buttons, the tool bar shows a toggle button with the visible label `snap` and the accessible name `snap to grid`; it is pressed while snapping is on, and activating it toggles the snapping preference ([UI-8]).
- [UI-62b] Outside a text field and without Ctrl, Cmd or Alt, the `X` key toggles the snapping preference ([UI-8]), by key position rather than the character typed; holding it down toggles once.
- [UI-62c] Toggling snapping while a drag is under way leaves that drag snapping as it did at its press; the next press follows the new preference, and so does the next vertex of a polygon being drawn, which stays under way.
- [UI-62d] Each tool bar control's visible label and key chip lie wholly within the control.
- [UI-63] In a window at least 640 CSS pixels wide, with no dropdown or dialog open, every control of the top bar and the tool bar lies fully inside the window and is covered by no other element; a bar whose controls do not fit on one row continues them on further rows.
- [UI-63b] In a window at least 640 CSS pixels wide and 480 high, with no dropdown or dialog open, every control of the zoom group lies fully inside the window and is covered by no other element.
- [UI-64] The board's canvas begins below the last row of the tool bar.
- [UI-65] The popover, the disconnected banner and the resyncing indicator start below the last row of the tool bar. (Umbrella ID over the three overlays.)
- [UI-66] The popover never extends below the bottom of the window.
- [UI-66b] A popover taller than the space between the tool bar and the bottom of the window scrolls on its own, so each of its rows can be reached.
- [UI-67] A left press released no more than 4 CSS pixels horizontally and no more than 4 CSS pixels vertically from where it began, at any zoom, is a click.
- [UI-67b] Such a click acts at the point where its press began, not where it was released.
- [UI-67c] Until the pointer has gone more than 4 CSS pixels horizontally or more than 4 CSS pixels vertically from where a left press began, the press moves, resizes, draws and sends nothing.
- [UI-67d] Once the pointer has gone farther along either axis, the press is a drag that follows the pointer from where the press began, and its release is no click even if the pointer has come back within 4 CSS pixels along both axes.
- [UI-67e] Panning with Space, the middle or right button, or the pan tool follows the pointer from its first pixel ([UI-1c]).
- [UI-67f] A double-click acts at the point where its second press began, not where it was released.
- [UI-67g] A double-click whose second press became a drag ([UI-67d]) is no double-click: it removes no vertex or bend, opens no note page and finishes no polygon, while the drag still acts.
- [UI-69] The disconnected banner and the resyncing indicator each also say "Edits are paused." ([UI-11]).
- [UI-70] An op this seat issued is unconfirmed from 500 ms after issue until echoed, refused, settled by a resync snapshot, or discarded from the outbox ([SYNC-13]).
- [UI-70b] An op echoed or refused within 500 ms of being issued is never unconfirmed: no object is marked for it and the unconfirmed chip does not show.
- [UI-70c] An image add is unconfirmed work from its drop or Ctrl+V while its file read, upload and add op are pending ([UI-5b], [UI-5c]); it ends at the add's echo or refusal, at a failed file read or upload, at its cancel ([UI-5h]), at an add op settling without applying, or at a resync snapshot that already holds it, regardless of the 500 ms op rule ([UI-70]).
- [UI-70d] From the issue of an image's add op until its unconfirmed work ends, the pending image add and that op are two separate unconfirmed units ([UI-70c], [UI-71f], [UI-74]).
- [UI-71] While an op is unconfirmed, the board marks each object it adds or updates as changed, whether the op is plain or a batch and whether it came from a gesture, a key or the popover.
- [UI-71b] While an op is unconfirmed, the board marks each object it deletes as deleting, and still draws it until the delete is echoed or refused.
- [UI-71c] While a room or hex delete is unconfirmed, the board also marks as deleting each object whose `parent` is that container ([ROOM-6c]).
- [UI-71d] An unconfirmed delete marks no line whose end it would free ([LINE-4b]).
- [UI-71e] An object that an unconfirmed op deletes is marked deleting, not changed, even when another unconfirmed op changes it.
- [UI-71f] While an image add is unconfirmed, the board marks its placeholder, once shown, or its added object as changed ([UI-70c], [UI-5d], [UI-99], [UI-24q]).
- [UI-71g] An object marked changed by several causes shows one changed mark; the causes do not stack visually ([UI-70d], [UI-71], [UI-72]).
- [UI-71h] While a `revert` is unconfirmed, the board marks each object its step changed that is on the board: as deleting when the revert removes it, else as changed ([UI-71], [UI-71b]).
- [UI-72] Held note text ([SYNC-15f]) marks its note as changed from the moment it is held until it is committed or dropped ([SYNC-15g]).
- [UI-73] An object's mark goes as soon as no unconfirmed op, no held note text and no unconfirmed image add marks it ([UI-70c]); a placeholder's mark goes when the placeholder goes.
- [UI-74] While any unconfirmed work exists — an unconfirmed op or an unconfirmed image add — the top bar shows a status chip reading "N unconfirmed", where N is the number of unconfirmed ops, meta ops included, plus the number of unconfirmed image adds, counted separately during their overlap ([UI-70d], [UI-74e]); with none, it shows no chip.
- [UI-74b] The chip's accessible name is "1 change unconfirmed" for one unconfirmed unit and "N changes unconfirmed" otherwise.
- [UI-74c] Held note text does not count toward the chip.
- [UI-74d] While edits are paused, the chip still shows "N unconfirmed", and it never says that the connection is lost or that edits are paused ([UI-69]).
- [UI-74e] An unconfirmed image add counts as one chip unit from its drop or Ctrl+V until its unconfirmed work ends ([UI-70c], [UI-70d]); it counts even when no op has been issued yet.
- *(informative)* A changed object is drawn faded, at about 0.55 alpha, with a dashed outline just outside it in `--wet-ink` amber; a deleting object is a faint ghost, at about 0.22 alpha, with a dashed `--blood` outline. Marks appear and go without animation. These are code constants covered by unit tests and reviewed through screenshots.
- *(informative)* Objects that undo or redo add are not drawn until their echo, so they carry no mark; only the chip counts their op. A placing action's previewed adds, including image placeholders, carry the chip's mark like any unconfirmed op ([UI-71], [UI-71f]).
- *(informative)* A placeholder's look is a client choice reviewed through screenshots; scenarios assert its id, box or marker, selection, mark and chip. If the upload reports natural dimensions different from the local file's, as the server does for a photo turned by its EXIF orientation, the box stays as shown, the reported dimensions go into props, and [UI-38b] restores the ratio on the next resize.
- [UI-75] (tombstone) withdrawn: echoes never change the selection; a placing action selects at the action ([UI-24k], [UI-24l]).
- [UI-75b] (tombstone) withdrawn: no adding action supersedes another on echo ([UI-24l]).
- [UI-75c] (tombstone) withdrawn: an image selects at its drop or keypress ([UI-5b], [UI-5c], [UI-24k]).
- [UI-75d] (tombstone) withdrawn: deleting a just-placed object restores the selection it replaced ([UI-24n]).
- *(informative)* Undo and redo neither select nor preview the objects they add ([UI-24o], [UI-24p]).
- [UI-76] A single-finger tap or drag on the canvas acts as a left mouse press and drag at the same point for every tool and gesture ([UI-67]), and the browser's own panning and zooming never consume the gesture. (Umbrella ID over touch gesture equivalence and native-gesture suppression.)
- [UI-77] (tombstone) withdrawn: `zoom +` and `zoom -` left the tool bar for the zoom group ([UI-88b], [UI-88c]).
- [UI-77b] A click or tap of `zoom +` multiplies the view's zoom by 1.25, and `zoom -` by 0.8, around the centre of the canvas, keeping the world point under that centre in place.
- [UI-77c] Zoom from the wheel or the buttons stays between 0.1 and 8.
- [UI-78] An op discarded from the outbox stops being unconfirmed at once: it is not counted in the chip and marks it alone caused go immediately, while surviving ops keep the usual marks ([UI-70], [UI-73], [UI-74]).
- [UI-80] The chamber name field is wide enough to show the whole of the text it holds whenever the top bar's first row has room for that text beside the top bar's other controls.
- [UI-80b] In a window at least 640 CSS pixels wide, however long the chamber name is, the rename button, the roster count and the skull button stay on the top bar's first row with the chamber name field.
- *(informative)* While the chamber name field is not focused, a name too long for it ends in an ellipsis; the field is never narrower than its 20-character width, and a focused field scrolls its text. Their look is reviewed through screenshots.
- [UI-81] The chamber name field's accessible description, which is also its tooltip, is the chamber's whole current name.
- [UI-82] The board's document title is the chamber's current name, and it follows every rename by any member.
- [UI-83] The landing page, before and after the obol reveal, a chamber's join page, and the error pages show `cudgelvtt <version>`, with the version of [CONF-7].
- [UI-84] The help dialog ([UI-35]) shows `cudgelvtt <version>`, the version the client was built with, which in a build of the whole product is the version of [CONF-7].
- [UI-87] The landing page, before and after the obol reveal, and a chamber's join page show a link to the URL in `landing.source_url` ([CONF-3]).
- [UI-87b] The link's text is that URL without its scheme, the `://` after it, and one trailing `/`. So `https://github.com/pierec/cudgelvtt` reads `github.com/pierec/cudgelvtt`.
- [UI-87c] Following the link on either page opens it in a new tab, and the page stays as it was, a revealed obol ([UI-10b]) or an obol typed into the join form included.
- [UI-87d] With `landing.source_url` empty, neither the landing page nor a chamber's join page shows a source link.
- [UI-87e] A chamber's join page shows the same source link as the landing page, with the same text ([UI-87b]).
- *(informative)* The link sits beneath `cudgelvtt <version>` ([UI-83]) on both pages, in the same quiet style, and the referring page is not passed on. Its look is reviewed through the `landing-initial`, `landing-reveal` and join-form screenshots of `tools/shots.py`.
- [UI-88] The top bar places the help button immediately left of the rename button.
- [UI-88b] The board shows a group of zoom controls over the lower-left corner of the canvas.
- [UI-88c] The zoom group holds, from top to bottom, `zoom +`, the zoom readout, `zoom -` and `reset zoom`.
- [UI-88d] The zoom readout shows the view's current zoom as a whole percentage, rounded to the nearest, followed by `%`.
- [UI-89] Every transient notice, playful or not, shows in one column, below every notice that arrived before it.
- [UI-90] The landing page, before and after the obol reveal, and a chamber's join page show a disclosure labelled `privacy`, folded at first so that only its label shows.
- [UI-90b] Activating the label unfolds the disclosure in place, without leaving the page, and the page stays as it was, a revealed obol ([UI-10b]) or an obol typed into the join form included; activating it again folds it.
- [UI-90c] The unfolded disclosure states these guarantees, in this order, and nothing else (umbrella ID over the table):

  | # | Guarantee | Backed by |
  |---|-----------|-----------|
  | 1 | No accounts, no emails, no passwords. The obol is the only key, and this server keeps only a salted hash of it. | [CHAM-3b], [CHAM-4] |
  | 2 | Looking around sets no cookie. Joining a chamber sets one that scripts cannot read and only that chamber receives. It holds a random id for your visit, the name you go by, and when it expires. | [CHAM-4n], [CHAM-4o], [CHAM-4b], [CHAM-4c] |
  | 3 | Your browser remembers the last name you chose, so the next chamber can greet you by it. | [UI-14b] |
  | 4 | No tracking, no analytics, no advertising. Every font, picture and script comes from this server, and nothing is fetched from anywhere else. | [UI-91] |
  | 5 | The server's log notes members coming, going and renaming, by chamber and by name, but never your address, your obol or your cookie. Its tallies, if the operator turns them on, count only totals and name no chamber, member or address. | [CHAM-3g], [CHAM-4l], [CONF-4h], [CONF-5e] |
  | 6 | Anyone holding the obol sees what is on the board. This server keeps what you put there until its operator removes the chamber, and pictures stay even after they are deleted from the board. | [CHAM-4], [PER-1], [PER-5b] |
  | 7 | This server is self-hosted: whoever runs it, and any proxy in front of it, may keep their own records, addresses included. Ask your host. | §GOAL non-goals |

- [UI-90d] A chamber's join page shows the same disclosure as the landing page, with the same guarantees ([UI-90c]).
- [UI-90e] The disclosure shows whether or not `landing.source_url` is empty ([UI-87d]).
- *(informative)* The disclosure sits beneath the source link ([UI-87]), or directly beneath `cudgelvtt <version>` ([UI-83]) when there is none, centred and quiet like them. It is built in: no setting changes it, and every guarantee holds under every configuration. It does not scroll into view when unfolded, and the page does not remember that it was unfolded. Its look is reviewed through the `landing-privacy` and `join-privacy` screenshots of `tools/shots.py`. A change to a statement in the table's "Backed by" column calls for re-reading the guarantee it backs.
- [UI-91] The landing page, before and after the obol reveal, a chamber's join page, the error pages, and the board request nothing from any origin other than the server's own; following the source link ([UI-87c]) is a navigation the member chooses, not a request the page makes.
- [UI-94] The 404 error page's main heading reads `A dead end. This path leads nowhere.`, whichever code the 404 carries ([API-4]).
- [UI-94b] The 500 error page's main heading reads `The chamber will not open. Try again in a moment.`
- *(informative)* The error pages are threshold pages. They show the hero, the `Cudgel VTT` wordmark, and one double-rule panel holding the status number, the heading and a way back to the landing page, with the version line beneath. They have no rivers, no source link, no privacy disclosure and no script, and they never repeat the request's path. Their copy lives in `vtt-visual-design.md`, and their look is reviewed through the `error-404` and `error-500` screenshots of `tools/shots.py`.
- [UI-93] A room, hex, frame, POI, line or image `label` is source text interpreted with the note markup of [OBJ-9f] to [OBJ-9j], [OBJ-9n] and [OBJ-9o]. Its tabs expand to the same spaces as in note text: enough spaces to reach the next multiple of four characters after markers are removed. It is drawn in the existing sans-serif label face, measured proportionally, including those spaces, at the kind's existing body size with its paper halo; headings are bold and keep [OBJ-9f]'s size order relative to that body size. Nothing else is interpreted.
- [UI-93b] A non-empty label is drawn as one block with one line per source line, including blank and rule-only lines. Lines break nowhere else, never wrap or clip, and no lines are capped or hidden at any zoom. Each line is centered horizontally within the block; a rule takes one body-text line and spans the widest drawn line.
- [UI-93c] A reader that needs one plain line from a label uses the first source line that is not a rule and whose marker-free drawn text trims to non-empty, with its outer spaces trimmed. If no such line exists, the label is treated as empty.
- [UI-93d] The label field of [UI-29] is a textarea showing the label source and growing to fit it. Enter commits a changed label as one `update`; Shift+Enter inserts a line break without committing; Enter during IME composition does not commit.
- [UI-93e] The whole drawn label block, including its blank and rule lines, is the drawn label for picking and label dragging ([UI-7c], [UI-30], [FRAME-11]).
- [UI-95] Text entered in a note's text field or a label field, typed, pasted or dropped, shows at once without the characters [OPS-18] refuses: a carriage return followed by a line feed becomes one line break, as does each other carriage return, U+000B, U+000C, U+0085, U+2028 and U+2029; every other character [OPS-18] refuses is removed.
- [UI-95b] Text entered in the chamber name field or the name prompt, typed, pasted or dropped, shows at once without the characters [CHAM-1k] refuses: a carriage return followed by a line feed becomes one space, as does each tab, line feed, other carriage return, U+000B, U+000C, U+0085, U+2028 and U+2029; every other character [CHAM-1k] refuses is removed.
- [UI-95c] A seat cleans the note text and labels of every op it sends as [UI-95] does, and every chamber name and display name it sends as [UI-95b] does, so a pasted copy ([UI-34d]), a remembered name ([UI-14b]) or a style change to an object whose stored text holds such characters is not refused.
- [UI-96] Where [UI-96g] allows animated playback, an image object whose GIF has multiple frames draws the composed current decoded frame on the existing board canvas, stretched and rotated as [UI-15c] says. Playback is independent in each seat and emits no op or signal and persists no playback state.
- [UI-96b] An animated GIF schedules each advance from the current decoded frame's `duration` and an application-owned accumulated deadline, never `VideoFrame.timestamp`; a duration of 10 ms or less uses a 100 ms delay instead. The accumulated deadline stands except after a long unpainted gap, as [UI-96j] says.
- [UI-96c] A finite GIF's continuous on-screen playback run is its initial frame sequence followed by `repetitionCount` repeats; it then retains the final decoded frame and requests no further playback wake.
- [UI-96d] A single-frame GIF stays on the ordinary static-image path and requests no playback wake.
- [UI-96e] An unfinished canonical GIF's run stops and releases all its playback state when its last visible image object leaves the culled board view; one object leaving while another remains visible does not interrupt the run. When the file becomes visible again, it starts a new continuous on-screen run at frame zero under [UI-96c]; a run that already finished under [UI-96c] or failed under [UI-96h] instead keeps its final or last decoded frame.
- [UI-96f] When the document becomes hidden, an unfinished GIF pauses at its current frame with its remaining delay. When the document becomes visible, it resumes the same continuous run with that remaining delay; hidden time neither advances the GIF nor is caught up.
- [UI-96g] Animated playback requires a secure context, a WebCodecs `ImageDecoder` whose `isTypeSupported("image/gif")` succeeds, a successful candidate-byte fetch, and successful decoding of the first frame. If any of these is absent or fails, the ordinary static image remains.
- [UI-96h] If GIF decoding fails after the first decoded frame, the seat stops playback, retains the last decoded frame still, and shows no notice.
- [UI-96i] Within one seat, every image object referencing the same canonical GIF file shares one playback run, its current frame and its finite-run progress. An object added while that file's run is visible joins it at the current frame instead of starting another run.
- [UI-96j] If paints stop without the document becoming hidden and the next advance is at least one outgoing-frame duration past that frame's deadline, the GIF does not catch up the unpainted time: it advances at most one frame and schedules the incoming frame's advance one incoming-frame duration after that paint. Lateness smaller than that bound still accumulates under [UI-96b]. For a finite GIF that one advance counts toward its run under [UI-96c], may finish it, and no repeats beyond it are caught up.
- [UI-97] Outside text entry and modal dialogs, when the roster and the Chamber scale panel are closed ([PRES-2d], [SCALE-32]) and no polygon is being drawn, Esc cancels any pending note-focus request; the note page stays open without taking text-field focus and the selection stays unchanged. If no note-focus request is pending, Esc clears the selection instead. Neither action changes the active tool or sends an op. Escape in a note editor retains its behavior ([UI-42d]).
- [UI-97b] A completed plain click on the board outside the current selection clears it unless the active tool selects an object or places objects, in which case that object or those objects become the only selection ([UI-7], [UI-24k]); a Beckon click leaves the selection unchanged ([BECKON-3]). Shift-clicks, drags and clicks while drawing a polygon keep their existing behavior.
- [UI-97c] The board acts only on the first keydown of an Esc press: the repeated keydowns of a held Esc do not close the roster ([PRES-2d]), abandon the polygon being drawn ([UI-27d]), cancel a ruler measurement ([UI-98g]), drop a pending note-focus request or clear the selection ([UI-97]).
- [UI-98] The tool bar presents the ruler as a normal tool button with its pressed state and a `Z` key chip; the help lists `Z` for the ruler tool ([UI-35b]).
- [UI-98b] Outside text entry and modal dialogs, an unmodified physical `KeyZ` press selects the ruler; Shift+Z, other modified Z presses and repeated Z presses do not select it, and Ctrl/Cmd+Z retains its undo behavior ([UNDO-13]).
- [UI-98c] The ruler measures only between clicks, not by dragging: the first click fixes an anchor, pointer movement shows a straight line and live distance, and the second click clears the measurement and returns to Select unless Shift is held, when the ruler remains selected and ready for another measurement.
- [UI-98d] With snapping on, each ruler endpoint snaps to the center of the topmost eligible object whose drawn outline contains the pointer, or else to the center of the eligible object whose outline is nearest within five world units; lines and frames are ineligible. With no such object, it snaps to the center of the active square or hex guide cell. With snapping off, it stays at the pointer ([LINE-5], [HEX-5b]).
- [UI-98e] If a plain first ruler click outside a selected hex clears that selection and changes the guide to square ([UI-97b]), the anchor uses the selected hex guide active at the click and stays fixed; the moving endpoint uses the newly active square guide. Object snapping still takes priority over guide snapping. Toggling snap with its control or X immediately re-evaluates the moving endpoint without pointer movement and leaves the anchor fixed ([UI-62b]).
- [UI-98f] The ruler displays the Euclidean distance between its ends as [SCALE-11] and [SCALE-12] read it, rounded up to the shown precision ([SCALE-10]): 37.41 world units read `3.75 sq` with no scale set, while exactly 37.4 read `3.74 sq`.
- [UI-98g] When the board handles Esc during an active ruler measurement and the roster and the Chamber scale panel are closed ([PRES-2d], [SCALE-32]), it cancels that measurement before idle Esc can clear the selection and leaves Ruler selected; changing tools also cancels the measurement. Note-editor, polygon and modal key handling stay unchanged ([UI-97], [UI-42d]).
- [UI-98h] A ruler measurement is seat-local and transient: it creates no op or undo entry, is not synchronized or persisted, does not affect another member's board, and is gone after reload.
- [UI-98i] The native double-click that completes a ruler measurement does not trigger the newly active Select tool's double-click action.
- [UI-99] An image add whose size is not yet read from its file 120 ms after its drop or keypress shows its placeholder as a drop-point marker from then until the size is read ([UI-99h]).
- [UI-99b] An image add whose size is read within 120 ms of its drop or keypress never shows a drop-point marker.
- [UI-99c] A drop-point marker marks the drop or paste point, snapped as an image's top-left corner snaps ([UI-8d]).
- [UI-99d] A drop-point marker is drawn as a square of the same size on screen at every zoom.
- [UI-99e] A dropped image's drop-point marker has its top-left corner on its point, and a pasted image's has its center on its point, as their boxes will ([UI-5], [UI-5b]).
- [UI-99f] A drop-point marker is selected, added to and removed from the selection by clicks on its drawn square, as an object is ([UI-7], [UI-7d]).
- [UI-99g] Dragging a drop-point marker moves its point, snapped as [UI-99c] says, and sends no op.
- [UI-99h] Once its size is read, a drop-point marker becomes the image's box with the same id, placed as a drop or paste of that image at the drop or paste point would place it, or, once the member has moved the marker, at the point it was moved to ([UI-5], [UI-5b], [UI-8e], [ROOM-3]).
- [UI-99i] If the size is read while the member drags the drop-point marker, the box continues the drag from where it appears: it follows the pointer's movement from then, and the release places it as [UI-5e] says.
- [UI-99j] A drop-point marker's label is drawn centered below it, as [UI-39] draws an image's below its box.
- [UI-99k] A selected drop-point marker shows no handles.
- [UI-99l] A drop-point marker is drawn pulsing, and holds still while the browser asks for reduced motion.
- *(informative)* The board reads an image's size from the start of its file rather than by decoding the picture, so its box usually shows within a few tens of milliseconds even for a large photo; the drop-point marker covers slow storage, such as online-only cloud files and network shares.
- *(informative)* A drop-point marker's size, about 30 CSS pixels, its white card, ink outline and picture glyph, the shape and speed of its pulse, and how its changed mark is drawn are look: code constants covered by unit tests and reviewed through screenshots. They hold for every marker, so the render list would only repeat them; scenarios assert its point, placement, screen-size constancy, selection, label, handles, mark and whether it pulses ([UI-13d]).
- *(informative)* A WebP's EXIF orientation is not applied, as Chromium draws WebP unturned; a GIF's box is its logical screen. With snapping on, a pasted image's box can land up to a quarter square from its marker's point when it arrives, since the marker snaps before the image's size is known.

## TRACE — Traceability

The acceptance suite is the executable form of this document. `acceptance.md` is generated from the suite and its latest run, and is never edited by hand. Tooling lives in `./vtt-testing.md`.

Scenario layers:

- `@http` — black-box scenarios driving the real binary over HTTP and SSE.
- `@ui` — browser-driven scenarios (Playwright) asserting through [UI-13].

Trace invariants, enforced by `make spec-coverage`:

- [TRACE-1] Every ID outside §ARCH and §TRACE is covered by at least one scenario.
- [TRACE-2] Every scenario carries at least one valid ID tag and exactly one layer tag; a tag naming an unknown ID is an error.
- [TRACE-3] No scenario tagged `@wip` exists on `main`.
- [TRACE-4] No uppercase RFC-2119 keyword appears in a statement without an ID, excluding the preamble before §GOAL.
