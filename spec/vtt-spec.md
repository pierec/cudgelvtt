# VTT v1 Specification

Working title: **cudgelvtt** ("cudgel" as a crude, yet effective tool).

Status: v0.127.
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
- The decision log records version-level history; tombstones record statement-level lifecycle.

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
- Unit conversion: "1 square = 10 ft" is implied at most; no unit is shown.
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
- [PRES-2c] Clicking the count again, or pressing Esc, closes the roster.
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
- [OBJ-18] `frame` props: `weight` (hair | fine | bold), `dash` (solid | dashed | dotted), `color` and `label`. (Umbrella ID over the prop set.)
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
- [FRAME-14] The popover of one selected frame offers a color with the line inks' swatch row ([UI-47e]), the weight and dash pickers ([UI-56], [UI-57]), the label field ([UI-29]), and front, back and delete; it has no size, shape, fill or decoration control. (Umbrella ID over the control set.)
- [FRAME-14b] A frame's weight, dash, color or label changed in its popover is sent as one `update`.
- [FRAME-15] Dragging a rectangle with the frame tool adds a frame with that box on release, snapped per [UI-8b] and adopting per [FRAME-4]; a click without a drag adds nothing ([UI-24e]).
- [FRAME-16] While a frame delete is unconfirmed, the board marks only the frame as deleting, none of its children ([UI-71b], [UI-71c]).

## HEX — Hexes

- [HEX-1] A hex fills its six-vertex outline with its color and centers its label block on its box center, offset per [OBJ-17]. The flat-top outline in box fractions is `(0,½) (¼,0) (¾,0) (1,½) (¾,1) (¼,1)`, clockwise; pointy-top is `(½,0) (1,¼) (1,¾) (½,1) (0,¾) (0,¼)`. Hits, line attachment and line clipping use the drawn outline under the existing rules; an empty box corner is not part of the hex.
- [HEX-2] The hex tool offers orientation, Size and fill color. Its defaults are flat-top, size 40 world units, and `#d9d2c3`; a stamp has an empty label. Tool options follow [UI-33c] to [UI-33e] and [UI-33h].
- [HEX-3] A click with the hex tool uses the normal topmost hit test ([UI-7c]). If that hit is a hex, it selects it; otherwise it stamps one hex of the tool's settings with its center at the click before snapping, even if a hex lies beneath the hit. A drag stamps nothing. Selection, returning to Select, and Shift follow [UI-24f] to [UI-24r].
- [HEX-4] Stamping, moving, resizing, pasting or duplicating a hex never takes in existing objects. A copy retains any descendants it carried under [UI-34i]. Ordinary objects placed or dropped in a hex can become its children under [ROOM-3b].
- [HEX-5] The board draws one guide. An active object-move gesture uses the grabbed object's guide: its orientation and size for a hex, the square guide otherwise. Outside such a gesture, the hex tool uses its own settings; another placing tool uses the square guide. With neither override, [HEX-5b] applies. The guide does not change merely because snap is off.
- [HEX-5b] Without a guide override, the first hex in selection order supplies its orientation and size for the hex guide; without a selected hex, the board shows the square guide. A hex resize holds its pre-gesture guide until release, then uses the resulting size.
- [HEX-6] For each orientation and size, one cell's box has world top-left `(0,0)`. For cell box `w × h`, the flat-top lattice adds integer combinations of `(3w/4,h/2)` and `(0,h)` to that cell's center; the pointy-top lattice adds integer combinations of `(w/2,3h/4)` and `(w,0)`. Pan, zoom and parent anchors do not move the lattice in the world.
- [HEX-7] With snap on, a stamp or hex-led move snaps the lead hex's unsnapped world center to the nearest center of its lattice by Euclidean distance, taking the smaller world `y`, then the smaller world `x`, on a tie. With snap off the position is free. Preview and release use the same rule; [UI-62c] still holds the snap preference from the start of a drag.
- [HEX-8] A hex handle resize keeps the opposite box corner fixed and uses the aspect-locked corner rule of [UI-38] with the hex's regular ratio. It never snaps. Existing children keep their parent and world positions under [ROOM-7b].
- [HEX-9] One selected hex offers fill color, label, front, back and delete. Size is changed with handles; orientation is not edited in the selected-object popover. Color and label edits are ordinary updates.
- [HEX-10] A paste with a pointer on the board uses [UI-34d] and [UI-34e], applying [HEX-7] if the lead is a hex. With snap on and a hex lead, a duplicate or off-board paste takes the lead's nearest cell and adds the down-right neighbor vector of [HEX-6]: `(3w/4,h/2)` for flat-top, `(w/2,3h/4)` for pointy-top. Other copied roots keep their offsets from the lead. In all other cases the existing off-board and duplicate offsets and snapping apply.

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
- [OPS-7] `meta` carries a chamber-meta patch with fields `name` and `skull`; it is persisted and broadcast like object ops ([SKULL-2]).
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
- [SYNC-2] On connect the first event is `snapshot`: `{client_id, meta: {name, skull}, seq, objects[], peers[]}`. `seq` is 0 before any op has applied, and `peers` includes the connecting client.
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
- [MEM-1i] [MEM-1h] counts a chamber's estimated object bytes: the bytes of each live object's id, parent and prop strings (label, note text, color, an image's `file` name), its polygon points, line ends, bends and decorations, plus a fixed allowance per object. Chamber meta, members, remembered ops and uploaded image bytes do not count ([MEM-1d] covers those).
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
- [UI-25] While a room, POI or frame is being drawn with its tool, the client shows a size readout next to it.
- [UI-25b] While a room, hex, POI, frame, note or image is being resized with its handles, the client shows a size readout next to it.
- [UI-25c] The size readout reads `<w> × <h>` in world units, each rounded to the nearest whole unit, after any grid snapping (`40 × 30`).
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
- [UI-27d] Esc or choosing another tool abandons the polygon being drawn, adding nothing.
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
- [UI-33c] Each object a tool places takes the options chosen for that tool, except that a dragged room or POI takes the dragged size ([UI-2]) and a polygon the box that fits its vertices ([UI-27b]).
- [UI-33d] A tool's options start at its kind's defaults and hold until changed or the page is reloaded; they are never sent or stored, and editing a selected object's properties does not change them.
- [UI-33e] Choosing a tool option sends no op.
- [UI-33f] With `polygon` chosen for the room or POI tool, a dragged rectangle places a `poly` through the four corners of its box.
- [UI-33g] A tool's size is in world units. Its default is 40 by 30 for the room tool and 5 by 5 for the POI tool; a typed size holds as [UI-33d] says.
- [UI-33h] A tool size that is not a positive number is refused, and the field shows the tool's size again.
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
- [UI-51] The top bar's controls are the chamber name field, the help button, the rename button, the roster count and the skull button. (Umbrella ID over the top-bar control set.)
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
- [UI-96b] An animated GIF schedules each advance from the current decoded frame's `duration` and an application-owned accumulated deadline, never `VideoFrame.timestamp`; a duration of 10 ms or less uses a 100 ms delay instead.
- [UI-96c] A finite GIF's continuous on-screen playback run is its initial frame sequence followed by `repetitionCount` repeats; it then retains the final decoded frame and requests no further playback wake.
- [UI-96d] A single-frame GIF stays on the ordinary static-image path and requests no playback wake.
- [UI-96e] An unfinished canonical GIF's run stops and releases all its playback state when its last visible image object leaves the culled board view; one object leaving while another remains visible does not interrupt the run. When the file becomes visible again, it starts a new continuous on-screen run at frame zero under [UI-96c]; a run that already finished under [UI-96c] or failed under [UI-96h] instead keeps its final or last decoded frame.
- [UI-96f] When the document becomes hidden, an unfinished GIF pauses at its current frame with its remaining delay. When the document becomes visible, it resumes the same continuous run with that remaining delay; hidden time neither advances the GIF nor is caught up.
- [UI-96g] Animated playback requires a secure context, a WebCodecs `ImageDecoder` whose `isTypeSupported("image/gif")` succeeds, a successful candidate-byte fetch, and successful decoding of the first frame. If any of these is absent or fails, the ordinary static image remains.
- [UI-96h] If GIF decoding fails after the first decoded frame, the seat stops playback, retains the last decoded frame still, and shows no notice.
- [UI-96i] Within one seat, every image object referencing the same canonical GIF file shares one playback run, its current frame and its finite-run progress. An object added while that file's run is visible joins it at the current frame instead of starting another run.
- [UI-97] Outside text entry and modal dialogs, when no polygon is being drawn, Esc cancels any pending note-focus request; the note page stays open without taking text-field focus and the selection stays unchanged. If no note-focus request is pending, Esc clears the selection instead. Neither action changes the active tool or sends an op. Escape in a note editor retains its behavior ([UI-42d]).
- [UI-97b] A completed plain click on the board outside the current selection clears it unless the active tool selects an object or places objects, in which case that object or those objects become the only selection ([UI-7], [UI-24k]); a Beckon click leaves the selection unchanged ([BECKON-3]). Shift-clicks, drags and clicks while drawing a polygon keep their existing behavior.
- [UI-98] The tool bar presents the ruler as a normal tool button with its pressed state and a `Z` key chip; the help lists `Z` for the ruler tool ([UI-35b]).
- [UI-98b] Outside text entry and modal dialogs, an unmodified physical `KeyZ` press selects the ruler; Shift+Z, other modified Z presses and repeated Z presses do not select it, and Ctrl/Cmd+Z retains its undo behavior ([UNDO-13]).
- [UI-98c] The ruler measures only between clicks, not by dragging: the first click fixes an anchor, pointer movement shows a straight line and live distance, and the second click clears the measurement and returns to Select unless Shift is held, when the ruler remains selected and ready for another measurement.
- [UI-98d] With snapping on, each ruler endpoint snaps to the center of the topmost eligible object whose drawn outline contains the pointer, or else to the center of the eligible object whose outline is nearest within five world units; lines and frames are ineligible. With no such object, it snaps to the center of the active square or hex guide cell. With snapping off, it stays at the pointer ([LINE-5], [HEX-5b]).
- [UI-98e] If a plain first ruler click outside a selected hex clears that selection and changes the guide to square ([UI-97b]), the anchor uses the selected hex guide active at the click and stays fixed; the moving endpoint uses the newly active square guide. Object snapping still takes priority over guide snapping. Toggling snap with its control or X immediately re-evaluates the moving endpoint without pointer movement and leaves the anchor fixed ([UI-62b]).
- [UI-98f] The ruler displays Euclidean distance in world units, rounded up to two decimal places and without a suffix: 37.421 reads `37.43`, while exact 37.42 reads `37.42`.
- [UI-98g] When the board handles Esc during an active ruler measurement, it cancels that measurement before idle Esc can clear the selection and leaves Ruler selected; changing tools also cancels the measurement. Note-editor, polygon and modal key handling stay unchanged ([UI-97], [UI-42d]).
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

---

## Decision log

- v0.127: a dropped or pasted image shows on the board at once, and a slow file read no longer overrides what the member does meanwhile. The board learned an image's size by decoding the whole picture, 114 to 531 ms for a large photo or map, before anything showed, counted or was selected, so a click or a second image in that time was overridden and the member saw no sign the drop took. The size now comes from the start of the file, PNG, JPEG, WebP or GIF, with a JPEG's or PNG's EXIF quarter turn applied as the board draws it, and the add counts as unconfirmed from the drop. An add whose size is still unread 120 ms after the drop, as on online-only or network storage, shows a drop-point marker: a small square of fixed screen size at the drop or paste point that guesses no size, pulsing unless reduced motion is asked for, which the member can select, move, label, reorder and delete, and which becomes the box when the size is known, from the point it was moved to. A size read within 120 ms never flashes a marker. An image takes the selection when its placeholder first shows, unless the member changed the selection or began another placing action since the drop, so the latest choice wins; holding the selection on the add from the drop, before anything is drawn, was considered and rejected. Delete/Backspace on a placeholder whose add op is not yet issued cancels the add and aborts its upload, with no op or notice, replacing the inert delete of v0.80; a label or layer change made before then travels in the add op. Copy and duplicate leave such a placeholder out, and undo and redo wait while one is pending, as they wait for an unanswered op, so an undo pressed right after a drop never undoes an earlier step. A file whose size cannot be read shows "That image could not be read."; a drop or paste with no PNG, JPEG, WebP or GIF file shows "Only PNG, JPEG, WebP and GIF images can be added." instead of failing silently or at the server; of several files, the first the board takes is added. A dashed box of guessed size jumps and re-snaps when the size arrives, and a header read alone gives no sign on slow storage; both were tried in prototypes and rejected. The marker's timing, placement, screen size, selection, label, handles and pulse are scenarios; only its look constants are reviewed through screenshots. An upload cancelled after the server stored it stays stored, as a deleted image's file does. The server still reports a turned photo's unturned size; a separate change addresses it. No op, wire or storage change. Reworded §GOAL, §TERM, [ARCH-16], [UI-5b], [UI-5c], [UI-5d], [UI-24b], [UI-24k], [UI-24n], [UI-24p], [UI-29], [UI-30], [UI-70c], [UI-71f]; withdrew [UI-5f]; added [UI-5h] to [UI-5p], [UI-13d], [UI-24s], [UI-99] to [UI-99l], [UNDO-21].
- v0.126: an image whose upload succeeds after the event stream drops no longer leaves its placeholder on the board for good. Its add is never sent, since edits are paused; the placeholder and its unconfirmed unit go, the selection returns to what the drop or paste replaced, and the paused notice says why. The member drops or pastes the image again once the connection returns. Sending the add after the resync was rejected: it contradicts [SYNC-15] and would hold an edit across a snapshot that may have moved or removed its room. No op, wire or storage change. Reworded [UI-5g].
- v0.125: the board gains a seat-local two-click straight-line ruler, with a live world-unit distance, endpoint snapping to eligible object centers or the active square/hex guide, and upward rounding to hundredths. Plain click-away still clears selection under [UI-97b]; when that clears a selected hex, the fixed anchor uses the guide active at its click and the moving end follows the newly active guide. A snap toggle immediately re-evaluates only the moving end. The second click returns to Select unless Shift is held; Esc cancels an active measure before idle deselection, and tool changes cancel it. Bare physical Z selects the ruler; a native completing double-click does not leak into Select's double-click action. Measurements have no op, undo, persistence or peer effect. No wire, storage or dependency change. Reworded [UI-1], [UI-1d]; added §TERM ruler and [UI-98] to [UI-98i].
- v0.124: Esc clears the selection while the board handles an otherwise idle key; a plain click away clears it unless its tool selects or places objects, with Beckon preserving selection and Shift-click, drag, polygon, note-edit and modal precedence unchanged. The help lists idle Esc deselection. This is seat-local and creates no op or undo step. Reworded [UI-35b]; added [UI-97], [UI-97b].
- v0.123: hexes are regular, labelled containers stamped with their own tool (4), in flat-top or pointy-top orientation. The board shows one seat-local guide for the current action or selection; stamps and moves honor snap and use a world-fixed hex lattice. Hexes share the room layer and its child behavior without nesting inside rooms or one another. Resize is free and leaves children in place. Hex-led copies use the copied geometry and step one hex cell for a snapped duplicate or off-board paste. Rooms and hexes compete for new children by box area, making the existing room comparison explicit. The new kind extends the existing object format without a schema or chamber-meta change (ADR 0075). Added [OBJ-19], [OBJ-19b], §HEX and [UI-13c]; extended the existing containment, tool, label, sync, copy and undo rules.

- v0.122: animated GIF ownership and test scope are clarified. Within one seat, duplicate objects referencing one canonical file share the current frame, finite-run progress, decoder/current/next retention and queue identity. A duplicate added during a visible run joins its current frame. Off-screen release and fresh-run restart happen only when the file's last visible object leaves; one duplicate leaving does not interrupt another. Many-GIF cadence is normatively best effort: independent deadlines can each cause a full-board paint, with no visible-animation cap, dirty-rectangle renderer or numerical cadence or latency gate. The finite scenario now observes the complete repeated sequence, the visibility scenario consumes a known part of a frame before hiding, and the cache scenario waits for actual decoded playback before counting requests; these strengthen evidence without changing the approved behavior. Added [ARCH-16f], [UI-96i]; reworded [ARCH-16c], [ARCH-16d], [UI-96e].
- v0.121: animated GIFs already accepted as image uploads now advance on the existing board canvas where secure WebCodecs GIF decoding works. Each seat decodes and schedules independently, with no playback op, signal, server state or persisted state. Decoded frame durations and application-owned deadlines drive playback, with a 100 ms floor for delays of at most 10 ms. A finite run plays the initial sequence plus `repetitionCount` repeats and rests on its final frame. Leaving the culled view releases an unfinished run and starts a fresh full run on return, including a fresh finite repetition allowance; finished and failed images keep their last frame. Document hiding instead pauses the same run and resumes its remaining delay without catching up. Only canonical `.gif` names trigger an explicit fetch, after ordinary static loading and with magic-byte verification. Unsupported or initially undecodable GIFs stay static, and later failure silently freezes the last decoded frame. The existing ticker gains delayed wakes, one board-wide FIFO bounds decode bursts, active playback retains only current/next frames and redecodes loops, and many-GIF cadence remains best effort with full-board paints and no numerical performance gate. No op, wire, storage, package dependency or server change (ADR 0074). Added [ARCH-16] to [ARCH-16e], [UI-96] to [UI-96h].
- v0.120: a page on a sibling subdomain can no longer write to a chamber as a member who visits it. A security audit found that `SameSite=Lax` keeps the session cookie off other sites' requests but not off those of a sibling subdomain, or another port of the same host, which share a site, and that nothing checked where a write came from: such a page could add objects, rename the chamber or the member, beckon, upload images and revert recent ops by guessing their seqs, or sign the visitor into its own chamber. Every request other than `GET` and `HEAD` now passes an origin check before anything else: a `Sec-Fetch-Site` header, when present, must be `same-origin` or `none`, so `same-site` never passes; otherwise an `Origin` header must name the request's own `Host`, or equal `public_base_url`'s origin when that is set; `Origin: null` is refused, and a write with neither header, such as one from curl or a script, passes. Refusals are 403 `cross_origin`. The six JSON routes now also require `Content-Type: application/json`, in any case and with any parameters, and refuse anything else with 415 `unsupported_media_type`, after the session and before the body; a script that posts JSON with `curl -d` must now declare it. Image uploads still take any declared type. Requiring a configured origin was rejected, since the server runs with no configuration and nginx's default proxy rewrites `Host`; so was requiring both headers, since a `no-referrer` policy turns a same-origin write's `Origin` into `null`. Event streams and other reads stay unchecked, so a sibling page can still show a visitor as present (ADR 0073). No op or storage change. Reworded [CONF-3], [API-4]; added [API-14] to [API-14g], [API-15] to [API-15d].
- v0.119: an upload is refused when its picture is too big to decode safely, not only when its file is too big. A 10 MiB file could declare billions of pixels, and every seat that scrolled to it would try to hold them all, which can bring down the tab on every rejoin. `quotas.image_pixels` (64 Mi pixels, 8192 by 8192) caps width times height as the file's header declares them, and for a GIF the box holding its screen and every frame, since browsers grow a GIF to fit an oversized frame. An upload over it is refused with `image_too_large`, the code and message members already know. The check is made only at upload: images already stored, or over a limit the operator lowered later, are still served and drawn. No frame cap: the board draws one frame at a time, so each paint is bounded by pixels and the file by its bytes. Decoding and re-encoding uploads on the server, in an isolated process or not, was rejected. Odin decodes only PNG and JPEG, and WebP would need libwebp. Re-encoding would inflate photos against the byte quotas, drop animation and change how files are named. It would also move decoding of hostile input from browsers' sandboxed, hardened decoders into the unsandboxed server. A polyglot stays inert because images are served with their sniffed type and nosniff. Structural validation was also declined, because a truncated file simply fails to draw. No wire or storage change. Reworded [CONF-3], [ARCH-13]; added [MEM-1p] to [MEM-1r].
- v0.118: giving a new object its `z` no longer scans the chamber, so a batch of adds near the object quota no longer holds a chamber for a quarter of a second. The server keeps the live objects' `z` values sorted, in memory only, and an assigned `z` is still `max(z)+1` over live objects, so deleting or lowering the top object frees its `z` again. A `z` that an `add` or `update` carries must lie within ±(2^53−1), the integers a client holds exactly, or the op is refused with `invalid_payload`; before, a `z` near the 64-bit limit made the next new object wrap to the bottom. An assigned `z` is clamped to that range, so a new object above an object at the limit takes the limit itself and ties by `id`. A `z` stored before stays as it is: it loads, moves, is put back by a revert, and makes the next new object take the limit. A high-water mark that never lowers was considered and rejected: one op could pin it at the limit until the chamber unloaded. No storage change and no new rejection code. Reworded [OPS-16e]; added [OBJ-4e], [OPS-19], [OPS-19b].
- v0.117: member text holds no control characters. ADR 0071 left text made of control characters rendering at six bytes for one, so a join could hold about seven times its chamber's state, and the chamber name and op ids, kept in raw database columns and the join page's title, could carry DEL and C1 controls such as CSI to an operator's terminal. Note text, labels, chamber names, display names and op ids now refuse U+0000 to U+001F, U+007F to U+009F, U+2028 and U+2029, except that note text and labels keep tabs and line feeds; names are checked after trimming, so an outer line break still trims away. Each field refuses with its existing code: `invalid_name`, `invalid_display_name`, and `invalid_payload` for text, labels and op ids. The board cleans text as it is typed or pasted, turning carriage returns, vertical tabs, form feeds, NEL and the separators into line breaks, or into spaces in names, and removing the rest; it cleans every op and rename it sends too, so a copy, a remembered name or a restyled object holding older text is not refused. Text stored before stays as it is: it loads, is sent escaped, moves and is put back by undo, and a session keeps its name until its member renames. Stripping on the server was rejected because it would rewrite what a member sent; bidi and invisible characters stay allowed (ADR 0071). New text now renders at most two bytes for each of its characters. No storage change. Reworded [OPS-10r], [OPS-16e] and the §MEM and §API notes; added [CHAM-1k], [CHAM-4p], [OPS-18] to [OPS-18c], [UI-95] to [UI-95c].
- v0.116: a chamber's op log is kept by size instead of by count, so its disk use no longer depends on how large each op is. The count limit allowed about 25 GiB per chamber through 256 KiB edits, and far more through undo and redo, since a revert's row holds every object it puts back. `op_log_retain_bytes` (64 MiB) bounds the bytes of every field each op's row stores, seq and timestamp counting 8 bytes each. A write that leaves more than the budget plus a slack of a tenth of it, at least 64 KiB, removes the oldest ops until the rest fit. An op larger than the whole budget is still applied and broadcast, and its own truncation removes it; 0 keeps none. Ordinary chambers keep more history than before, about 186k ops at the default. `op_log_retain` is withdrawn: it is still checked, has no effect, and the server warns that it does nothing, so existing configs still start. Each op's row stores its bytes, and a chamber's first write after the upgrade fills them in; no chamber is refused. Also considered: keeping or renaming the count beside the bytes, reusing the old key in bytes, refusing it, counting only the payload, a per-op allowance, SQLite's page usage and the file size (ADR 0072). Reworded [PER-4], [PER-4d], [CONF-3]; withdrew [PER-4b]; added [PER-4e], [PER-4f], [PER-4g].
- v0.115: object ids are canonical uuids. A security audit found that object ids had no length cap: the server took any non-empty string up to the op body limit, and only the chamber state quota bounded it. An `add`, in a batch or not, and a beckon target now take only a uuid written as 32 lowercase hex digits in groups of 8-4-4-4-12 joined by hyphens, of any version, and anything else is refused with `invalid_payload`. Objects already stored under other ids load, change, delete and undo as before; beckoning one is refused. A 64-byte cap was considered and set aside in favour of a fixed format the client already generates. Reworded [OBJ-1], [BECKON-5]; added [OPS-17].
- v0.114: text travels and keeps at its own size. The server wrote every character outside printable ASCII and most of Latin-1 as a six-byte `\u` escape, so a note in Polish went out about a third larger, Cyrillic and Arabic two and a half to three times, CJK twice and an emoji three times, in every event, snapshot, JSON response and stored op. JSON the server sends now writes characters as UTF-8 and escapes only `"`, `\`, the control characters U+0000 to U+001F and U+007F to U+009F, and the line and paragraph separators U+2028 and U+2029; members see the same text either way. Escaping DEL, the C1 controls and the separators beyond what JSON requires costs ordinary text nothing and keeps them out of terminals and line-splitting tools that read a chamber's database; escaping bidi and invisible characters was rejected, since it protects no member and costs right-to-left text. Quotes, backslashes, line breaks and control characters are escaped as before, so text made of control characters can still render at six bytes for one. Stored ops and objects are written the same way and older rows keep reading, with no migration; headers are unchanged (ADR 0071). Added [API-13], [API-13b]; reworded the §MEM note on what a join holds. No op change.
- v0.113: undoing a big delete can no longer be refused as too large and lose what it deleted. Undo used to resend everything a delete removed as one op, which past 256 KiB (about a thousand short notes, a few long ones, or two long-labelled lines freed) was refused, and the step and the objects went with it. Undo and redo now send a `revert` naming the seq of the step's op. The server keeps a record of what each recent op changed, in memory only, up to `quotas.revert_bytes` (32 MiB), and puts it all back as one op with one seq. It refuses with `revert_superseded` when anything the op changed has since been changed by an op that still stands, and with `revert_expired` when it no longer holds the record. The server now decides supersession, so an undo pressed while another member's edit is on its way can no longer overwrite it, and a step blocked by an edit that is itself undone becomes undoable again. A revert's event may be larger than 1 MiB: it goes out as one event that does not count toward the 1 MiB a member's stream may fall behind, and a member still receiving one when a second arrives is dropped and resyncs. Undo and redo do nothing while this seat has an unanswered edit, and show the paused notice while edits are paused. A revert puts back what existed before the op first and then removes what did not, so a removed room takes only the objects that still name it; it is judged once on the end state, and the object quota refuses it only when it leaves the chamber over the limit and with more objects than before. A revert that would change an object's kind is refused with `kind_mismatch`. Each record weighs at least one fixed allowance, and an add's record weighs the ids it added, so the cap bounds adds too. Undo after a redo reverts the redo, whose record is the newest. A resync keeps the undo history: the server now judges whether a step can still be undone, so a dropped connection no longer costs it. An action, undo or redo the server applied still lands in the history when a reconnect loses its echo and the resync snapshot settles it, with the seq the server answered, so undo always reverts the newest change. Splitting the undo on the client was rejected: paced by the author's round trips, a split 12 MB restore dropped a member reading at 5 Mbit/s. A chamber rollback, a client-held store of deleted objects, a fetch of restored content and a larger op body limit were also considered (ADR 0070). Reworded §UNDO, [UNDO-2], [UNDO-4], [UNDO-7d], [UNDO-7e], [UNDO-11], [UNDO-14], [OPS-1], [OPS-12f], [SYNC-9c], [SYNC-12], [SYNC-16g], [MEM-1], [CONF-3], [API-2], [API-4], [UI-71], [ARCH-13], §TERM; withdrew [UNDO-3b], [UNDO-15], [SYNC-16h]; added [OPS-16], [OPS-16b] to [OPS-16h], [SYNC-3c], [SYNC-9d], [SYNC-9e], [SYNC-9f], [UNDO-17] to [UNDO-20], [MEM-1l] to [MEM-1o], [UI-71h], [ARCH-15].
- v0.112: no single change can knock members off the board any more. An op event larger than the 1 MiB a subscriber's stream may fall behind disconnected every member, the author included. A delete made one easily, since each line it freed travelled with all its props, label included, and so did a note of characters the stream writes six bytes for one. A delete now sends each freed line as its two new ends only, which clients set on the line they already hold, and an op whose event would still be larger than 1 MiB, such as a delete freeing many thousands of lines, is rejected with `event_too_large` and changes nothing. Each event is rendered once, before its op is committed, and shared by every subscriber's stream, so a large op costs one render under the chamber lock instead of one per member: with 30 members, a 12 MB delete had held the lock for 6.7 s. Known limits: a member who sends changes faster than another's connection takes them can still get that member disconnected, since op rate limiting stays with the reverse proxy; undoing a delete that freed long-labelled lines is still refused as too large. Line conversions change on the wire and in the op log (ADR 0068, ADR 0069). Added [SYNC-9c], [ARCH-14]; reworded [LINE-4b]; extended [API-4].
- v0.111: a chamber's state has a byte quota, so one member can no longer fill the server's memory with text. `quotas.chamber_state_bytes` (16 MiB) bounds the estimated bytes of a chamber's objects, the same estimate [MEM-4] evicts by: an op that leaves a chamber over it and larger than before is rejected with `state_quota_exceeded`, a batch judged once after its last op, and a chamber already over it, such as after the quota was lowered, loads and keeps every op that does not grow it. The quotas the core enforces and that estimate are decided in one core module. Memory across chambers stays with the operator: `max_loaded_bytes` still only evicts. An op complexity budget, per-field length caps, a server-wide admission limit and a shared snapshot were considered and not adopted (ADR 0067). Added [MEM-1h] to [MEM-1k], [ARCH-13]; extended [MEM-1], [CONF-3], [API-4]. No storage change.
- v0.110: the server limits how long a request may take to arrive and a response to leave, so a client that trickles bytes can no longer hold a connection slot indefinitely. Four keys set the limits: `read_timeout_seconds` (15 s without a byte, the wait for a request included, replacing a fixed 60 s per read), `head_timeout_seconds` (10 s for a whole head from its first byte), `body_timeout_seconds` (120 s for a whole body after its head, which also limits reading the rest of a request after a closing answer) and `response_timeout_seconds` (120 s for a whole response); event streams are exempt. A missed limit closes the connection without a response, so clients treat it as never answered ([SYNC-13b], [SYNC-14d]). Per-address connection limits and a cap on event streams across chambers stay with the reverse proxy (non-goals). Added [MEM-5] to [MEM-5f]; extended [CONF-3]. No op, wire or storage change.
- v0.109: a browser that reaches a dead end is shown a page instead of JSON. On the public listener, a 404 or a 500 answering a request whose `Accept` lists `text/html` at a quality other than 0 is a threshold-style error page served as `text/html`: the hero, the wordmark linking to the landing page, one double-rule panel with the status number, a heading and a way back to the landing page, and the version line, with no rivers, source link, privacy disclosure or script. Both 404 codes, `not_found` and `unknown_chamber`, share one page headed `A dead end. This path leads nowhere.`; the 500 page is headed `The chamber will not open. Try again in a moment.` `*/*`, `text/*` and every other `Accept` keep the JSON error and status of [API-4], so the client's own requests and event stream are unchanged; a 500 that does not answer HTML keeps its empty body, and the metrics listener is untouched. Since the error body is no longer JSON for every request, [API-4] now gives each code its status and leaves the body to [API-12] (ADR 0066). No op or storage change. Reworded [API-4], [UI-32b], [UI-83], [UI-91]; added [API-12], [API-12b], [UI-94], [UI-94b].
- v0.108: the obol reveal gets a dedicated threshold route, `GET /c/{id}/reveal`. Creating a chamber in the landing app shows the obol reveal and pushes `/c/{id}/reveal` to browser history, with no full page navigation; browser back from `/c/{id}/reveal` returns to `/` and shows the landing page before the obol reveal, and browser forward to `/c/{id}/reveal` restores the obol reveal in place within the same landing app visit. A direct `GET /c/{id}/reveal` serves no obol ([CHAM-3c]): it redirects 303 to `/c/{id}/join`, or 303 to `/c/{id}` when the visitor already has a valid session for that chamber. Non-canonical case gets a 308 to the canonical obol reveal route ([CHAM-2b]). The route is part of the existing threshold app; the revealed chamber link keeps its canonical `/c/{id}` href and [UI-10j] modified-click behavior. No op, wire or storage change. Reworded [API-1], [CHAM-2b], [UI-10b]; added [UI-10k].
- v0.107: chamber entry is split from board delivery. `GET /c/{id}` is board-only: with a valid session it serves the board shell, else it redirects 303 to the chamber join page at `GET /c/{id}/join`. `GET /c/{id}/join` serves the chamber-scoped threshold join UI; with a valid session for that chamber it redirects 303 to `/c/{id}`. Canonical-id case normalization keeps its 308 redirect on both routes. The chamber join page is part of the threshold app, not a separate page app, so the landing page, obol reveal and chamber join share one threshold shell and one client bundle. Activating the revealed chamber link in the landing app transitions client-side to the chamber join page and pushes its route, with no full page navigation; browser back from that history entry restores the obol reveal in place within the same landing app visit. The revealed chamber link keeps its canonical `/c/{id}` href, so new-tab, modified-click and external navigation follow normal routing. The chamber-scoped `POST /c/{id}/join` and its [CHAM-4h] obol check are unchanged. No op, wire or storage change. Reworded [API-1], [CHAM-2b], [CHAM-4h], [CONF-3], [UI-32b], [UI-83], [UI-87], [UI-87c], [UI-87d], [UI-87e], [UI-90], [UI-90b], [UI-90d], [UI-91]; added [UI-10j].
- v0.106: POIs gain the rooms' `ellipse` shape: a square box draws a circle, and independent `w` and `h` allow ellipses. An ellipse POI follows a rect POI for placement, resizing, labels, icons, clipboard operations, undo, sync, persistence, wall snapping and small-object center snapping; only its drawn, hit-test and line-clipping outline differs. The selected and tool shape pickers offer it between `rect` and `polygon`, converting it to a polygon traces 16 vertices, and a point made an ellipse gains the existing half-square box. `rect` remains the tool default, the `circle` icon is unchanged, existing objects need no migration, and `MODEL_VERSION` stays at 9 (ADR 0065). Reworded [OBJ-15], [UI-2], [UI-2b], [UI-2c], [UI-2d], [UI-8e], [UI-26], [UI-26c], [UI-31], [UI-31e], [UI-31f], [UI-31g], [UI-31h], [UI-31i], [UI-33b]; added [UI-13b], removed the ellipse-POI non-goal, and updated §TERM.
- v0.104: a POI can carry an icon, a simple symbol that marks what it is: `circle`, `square`, `triangle`, `diamond`, `star` or `cross`. On a rect or polygon POI the icon is a filled silhouette in the label ink over the fill, centered where a room's label would sit, spanning most of the box's shorter side up to a cap; it is sized in world units, so it zooms with the board as labels do. On a point POI the icon replaces the dot, filled with the POI's color at one on-screen size, and the circle around it becomes the point's outline for clicks, line ends and clipping. A POI without an icon is drawn as before. The popover of one selected POI and the POI tool offer an icon picker, `none` first; picking sends one `update`, picking the shown icon sends nothing, and changing a POI's shape keeps its icon. On the wire and in storage `icon` is an optional POI prop, omitted for none; an unknown name, `none`, `null` or a non-string is refused, as is an icon on any other kind ([OPS-10o]), and a stored icon this build does not know loads as none, with no migration (ADR 0064). Sizes, the halo and the optical balance of the symbols are look, reviewed through screenshots. Reworded [OBJ-15], [UI-2b], [UI-13], [UI-31], [UI-31d], [UI-33b]; added [OBJ-15c], [UI-2e], [UI-31f] to [UI-31k], [UI-92] to [UI-92d], and `icon` to §TERM.
- v0.105: labels on rooms, frames, POIs, lines and images use notes' light markup and hold several centered lines, with kind-specific block placement, whole-block hits and a multi-line popover field; readers needing one plain line use its first readable line. Labels remain strings and the change is client-only: no op, wire or storage change. Reworded [BECKON-10], [FRAME-9], [UI-12], [UI-13], [UI-15b], [UI-30], [UI-31], [UI-31b], [UI-39]; added [ARCH-12], [UI-93] to [UI-93e].
- v0.103: the snap toggle's visible label shortens to `snap` so it fits the tool bar's shared width with its `X` chip; its accessible name stays `snap to grid`, which still contains the visible word. Every tool bar control must hold its whole label and key chip ([UI-62d]), asserted by a scenario, while the bar's look stays screenshot-reviewed. The chamber shell sketch is redrawn to the current tool bar. No op, wire or storage change. Reworded [UI-62]; added [UI-62d].
- v0.102: the tool bar runs pan, select, room, POI, note, line, frame, beckon, so the tool keys read `1 2 3 Q W E R A` from left to right; each tool keeps its key. The `X` key toggles snap to grid, by key position and outside text fields, like the tool keys; holding it toggles once, and Ctrl/Cmd+X does nothing. The toggle shows `X` as its key chip, and the help lists it. A toggle during a drag leaves that drag as it started; the next press, or the next vertex of a polygon being drawn, follows the new setting. No notice is shown, and snapping stays a per-client preference. No op, wire or storage change. Reworded [UI-1], [UI-1d], [UI-1e], [UI-35b]; added [UI-62b], [UI-62c].
- v0.101: snap to grid becomes a toggle button in the tool bar, pressed while snapping is on, instead of a checkbox; snapping stays a per-client preference, on by default. Every tool bar control shares one width so wrapped rows line up, which is look reviewed through screenshots. No op, wire or storage change. Reworded [UI-62].
- v0.100: the threshold pages tell members plainly what this server keeps about them. Below the source link, or below the version line when there is none, the landing page, before and after the obol reveal, and a chamber's login form show a `privacy` disclosure, folded at first; unfolding it stays on the page, so a revealed or half-typed obol stays on screen. It states seven built-in guarantees that operators cannot configure, each naming the statements behind it, so a change to cookies, logging, metrics or storage shows which line needs re-reading. Four guarantees had no statement behind them and now have one: neither visiting nor creating a chamber sets a cookie, only a join does; the session cookie is the only cookie the server ever sets; no log line holds a client's address; and the threshold pages and the board fetch nothing from any other origin. The disclosure admits what is kept, including that the log names members by chamber and name as they come, go and rename, and that pictures outlive their deletion. The help dialog and the board's rejoin overlay show no disclosure. No op, wire or storage change. Added [CHAM-4n], [CHAM-4o], [CONF-4h], [UI-90] to [UI-90e], [UI-91].
- v0.99: the board chrome is rearranged. The tool bar holds only the tools and `snap to grid`. Help moves to the top bar, immediately left of rename. Zoom leaves the bar for a small vertical group over the canvas's lower-left corner: `zoom +`, a readout of the current zoom as a rounded whole percentage, `zoom -`, then `reset zoom`. From 640 by 480 pixels every control of the group is on screen and uncovered. Refusals and playful notices share one column at the lower right, in arrival order, oldest at the top. Zoom step, limits and reset are unchanged, and the buttons do not disable at the limits. Corners, sizes and the look are reviewed through screenshots. No op, wire or storage change. Reworded [UI-35], [UI-51] and the touch non-goal; tombstoned [UI-52], [UI-77]; added [UI-63b], [UI-88], [UI-88b], [UI-88c], [UI-88d], [UI-89].
- v0.98: frames group the map. A `frame` is a new kind: a labelled border with a line's weight, dash and ink and no fill, drawn atop with POIs, notes, lines and images. It holds rooms and other objects, a room in it keeps its own children, and frames never nest, so the hierarchy is at most frame, room, object; `parent_not_room` and `room_cannot_have_parent` give way to `parent_not_container` and `invalid_parent`. Drawing with the frame tool (R) adopts the world-parented objects inside the frame in the same batch; a dropped room joins the smallest frame holding it, any other object the smallest room, else the smallest frame. Moving a frame moves its members. A resize that moves a room's or a frame's anchor now keeps its children where they are in the world, one batch and one undo step, where a room's children used to shift with its anchor. A polygon room's vertex drag, edge insert or vertex removal that moves its anchor keeps its children in place the same way. Deleting a frame releases its children at their world positions through reparent `effects`, and undo returns them. With the select tool a frame is hit on its border and label among the atop objects and, below rooms, through its empty interior, where a drag box-selects unless the frame is selected and then moves the selection. Lines don't attach to frames; a beckon on a frame's interior beckons the frame (ADR 0062, ADR 0063). Tombstoned [OPS-10a], [OPS-10b]; reworded [ARCH-10], [OBJ-2b], [OBJ-4c], [OBJ-5b], [OBJ-6], [OBJ-17], [ROOM-1], [ROOM-1b], [ROOM-3b], [ROOM-3d], [ROOM-3e], [ROOM-6e], [ROOM-7], [ROOM-8b], [LINE-2], [LINE-5], [OPS-10j], [OPS-10y], [SYNC-3], [SYNC-16d], [API-4], [UI-1], [UI-1d], [UI-7c], [UI-13], [UI-22], [UI-22e], [UI-24e] to [UI-24h], [UI-25], [UI-25b], [UI-28], [UI-28b], [UI-28c], [UI-29], [UI-33], [UI-33b], [UI-34h], [UI-34i], [UI-34n], [UI-34p], [UI-36], [UI-37e], [UI-37f], [UI-47e], [UI-48], [UI-48e], [UI-61], [UI-85], [UI-85c]; added §FRAME, [OBJ-18], [ROOM-7b], [OPS-14], [OPS-15], [UNDO-7e].
- v0.97: the note page shows a formatting legend at its foot, below the text field: `# Heading`, `## Smaller`, `**bold**`, `---`, `->center<-` and `\**kept**`, each written as a member types it, and nothing the note draws as written. The legend is static and always shown; clicking it keeps the edit, the focus and the caret. The page grows by the legend's height, so the field still shows about 25 lines. The chip look and how the row wraps below 640 pixels are reviewed through screenshots. No op, wire or storage change. Added [UI-46p], [UI-46q].
- v0.96: the threshold pages link to where cudgelvtt's source lives. Beneath the version line, on the landing page before and after the obol reveal and on a chamber's login form, a link points to `landing.source_url`, which defaults to `https://github.com/pierec/cudgelvtt`. The link reads the URL without its scheme and trailing slash, and opens in a new tab, so a freshly revealed obol or a half-typed one stays on screen. An operator may point it elsewhere, or set it empty to hide it on both pages, and a missing key means the default. The key keeps its `landing.` name although the login form shows the link too. A value that is not an absolute `http` or `https` URL with a host, or that holds whitespace or a control character, stops startup. The help dialog and the board's rejoin overlay show no source link. No op, wire or storage change. Reworded [CONF-3]; added [CONF-9], [UI-87] to [UI-87e].
- v0.95: a note line can be centered, and headings come in two sizes. A line written `->text<-` is drawn without its markers, centered on its visible text within the note's text width, and so is each wrapped piece; spaces just inside the markers are dropped, the one exception to keeping every space. Centering is exact, so a centered line may sit half a column off its neighbours, while other lines keep their columns. A heading prefix comes first, so `# ->Title<-` is a centered heading and `-># Title<-` a centered line reading `# Title`; `\->` keeps the markers as written, and a line with one marker, or with anything but a heading prefix before `->`, is drawn as written. A centered line wider than an unwrapped note starts at its left edge and is clipped like other overflow. `# ` is now the larger heading and `## ` a smaller one, both bold; `### ` and deeper are drawn as written, so existing notes using them change appearance, as do existing lines between `->` and `<-`. Heading sizes are look, reviewed through screenshots; only their order is normative. No op, wire or storage change. Reworded [OBJ-9e], [OBJ-9f], [OBJ-9i], [OBJ-9k], [UI-12], [UI-13], [UI-46i]; added [OBJ-9n], [OBJ-9o], [OBJ-9p].
- v0.94: chamber creation can be gated. `creation.mode` is `free`, the default and unchanged, or `danake`, where `POST /chambers` needs the operator's `creation.danake`, matched ignoring case, hyphens and whitespace, and refused with `invalid_danake`; a `danake` that is not a string is `invalid_payload` in every mode. A `creation.danake` of 1 to 7 characters stops startup in every mode, and an empty one in the `danake` mode. Each key in [CONF-3] now says when it is in effect; a key set while not in effect, such as `metrics.port` with metrics off or `creation.danake` in the `free` mode, has no effect but is still validated, so an invalid value stops startup either way. An unknown key in the config file stops startup, while an unknown `VTT_` environment variable is ignored, as before. The landing page asks for the danake in a "Pay the Ferryman" step; joining is unchanged. No op, snapshot or storage change; the wire change is in ADR 0061. Reworded [CHAM-1], [CONF-2c], [CONF-3], [API-4], [API-8], [UI-10d]; added [CHAM-1e] to [CHAM-1j], [CONF-8], [CONF-8b], [UI-10i], [UI-86] to [UI-86e].
- v0.93: the popover names where its subject is drawn, under its title: `beneath` for rooms, `atop` for POIs, notes, lines and images, so it shows why front and back never lift a room over a POI. It follows the placing tool while one is active, shows for a selection all in one layer, and shows nothing for a selection that spans both. A hover tooltip explains each word. Look is reviewed through screenshots. No op, wire or storage change. Added [UI-85], [UI-85b], [UI-85c].
- v0.92: the product carries a version. `cudgelvtt --version` prints it and exits without reading configuration or listening, wherever the flag appears among the arguments; the metrics gain `cudgelvtt_build_info`, the one metric with a label, `version`; the landing page and a chamber's login form show it in a quiet footer, and the help dialog shows the version the client was built with. How a build derives the string lives in ADR 0060, not here. No op, snapshot or storage change. Reworded [CONF-4d], [CONF-5e], [CONF-6], [CONF-6b]; added [CONF-7], [UI-83], [UI-84].
- v0.91: the chamber name field in the top bar grows to show the whole name while the bar's first row has room. Beyond that it fills the room left beside the other top-bar controls, which stay on the first row from 640 CSS pixels wide, and the name ends in an ellipsis while the field is not focused. The full name is the field's tooltip and accessible description. The board's tab title follows renames instead of keeping the name the page loaded with. The [CHAM-1c] limit of 120 characters is unchanged. No op, wire or storage change. Added [UI-80], [UI-80b], [UI-81], [UI-82].
- v0.90: a member can beckon. A new beckon tool on key `A` calls the other members' attention to the object, line or point clicked; each other member's board pulses a light on the target and shows a notice in the playful stream for 6 seconds, and clicking the notice pans their view to the target without changing the zoom. The acting seat lights the target at once and confirms in the stream once the server accepts. Beckons travel as the first signal kind over a new `POST /c/{id}/signals`, the route for ephemeral member input, whose body is a typed envelope `{type, target}`, and arrive as a `beckon` SSE event carrying one world box; they are never ops, never stored, take no `seq` and leave no undo step. A session without an open stream is refused with `not_connected`, not `invalid_session`, so it never opens the rejoin overlay (ADR 0058). Added §BECKON, [API-11], the §API note on delivery contracts, and §TERM's signal and beckon; reworded [ARCH-3], [CHAM-6], [API-1], [API-4], [UI-1], [UI-1d], [UI-13] and §TERM's event.
- v0.89: the Copy button beside a freshly revealed obol confirms a copy in its own label: it reads `Copied!` for two seconds after the clipboard write succeeds, then `Copy` again. It stays enabled, and another press copies again and restarts the two seconds. A failed write, such as on a server reached over plain HTTP where the browser offers no clipboard, shows no confirmation, so the button never claims a copy that did not happen. The accessible name follows the label; there is no separate live announcement. The button's width and look are reviewed through the `landing-reveal` screenshot. No op, wire or storage change. Added [UI-10e] to [UI-10h].
- v0.88: a line can carry decorations, so members draw distinct path kinds on an overland map. `double` draws the line as two thin rails a fixed on-screen distance either side of its curve, keeping its weight, dash, color and label; `crossed` adds two short solid ticks across the curve near its ends, clear of a label at the middle. A selected line and the line tool offer one checkbox for each, off by default; toggling one on a selected line sends one `update`, so every member sees the same path kind. On the wire and in storage they are an optional `decorations` list, omitted when empty, refused with a repeated or unknown value, and listed by the server in a fixed order (ADR 0057). Lines stored, snapshotted or copied before this change load undecorated, and undecorated lines keep their exact prop set and look. Rail gap, tick length and tick positions are look, reviewed through screenshots. Reworded [OBJ-14], [UI-13], [UI-33b], [UI-59]; added [OBJ-14d], [OBJ-14e], [OPS-13], [LINE-8], [LINE-8b], [LINE-9], [UI-79].
- v0.87: `clear` is no longer an op type: a submitted `clear` is refused as `invalid_payload` like any unknown op type, so no member can empty a chamber in one op and no seat clears its history from a clear event. Old chambers keep their write-only `clear` rows in the op log; their objects projection already reflects the clear, so there is no migration or `MODEL_VERSION` bump. The op envelope set drops to five shapes and the persistence port loses the `cleared` projection change (ADR 0056); the top bar's no-clear-control scenario and harness wording go, with [UI-51] still covered. Tombstoned [OPS-6], [UNDO-12b]; reworded [OPS-1], [OPS-6b], [OPS-12f], [SYNC-16g], [UNDO-12], [API-2] and the §GOAL non-goals.
- v0.86: Skull clips and uploaded images are cacheable in the member's browser for a month with `Cache-Control: private, max-age=2592000, immutable`; while the copy is fresh no request reaches the binary, so the seat-held bytes, `AudioContext` and `MediaStream` of ADR 0055 are unnecessary. The clip carve-out changes [API-10] and adds [API-10h]; images move from revalidation to freshness in [API-10e], with [API-10i] naming the browser behavior. [SKULL-20] and [SKULL-21] count requests to the server, not cached media-element responses. A changed clip, or a deleted image, can remain visible from one browser's cache until the month elapses; hash image names keep edits fresh, and `private` still keeps shared caches out. No op, wire body or storage change; HTTP headers change. Both cache policies are folded into the rewritten ADR 0054 and ADR 0055 is withdrawn. Reworded [API-10], [API-10e], [SKULL-20], [SKULL-21]; added [API-10h], [API-10i].
- v0.85: Skull clips are acquired on first play and their bodies are not downloaded again by that seat, including after a reload; the existing `no-cache` plus strong byte-derived ETag on every `/static/` response already gives that for fonts, scripts and styles, so asset URLs and Vite output stay as they are. Uploaded images gain `Cache-Control: private, no-cache` and a strong ETag taken from their SHA-256 filename, so a member's browser revalidates without a body transfer while shared proxies cannot store one member's art; the session check still runs before any 304. No op, wire body or storage change; HTTP response headers on the image route change (ADR 0054). Added [API-10e], [API-10f], [API-10g], [SKULL-20], [SKULL-21].
- v0.84: this seat's op outbox becomes one named mechanism — issued, unsettled ops plus the rules that settle, resend and discard them — with one in-flight part and unposted ops behind it. Unposted ops discard work the server no longer needs: later updates absorb earlier ones per top-level field with `props` as one field and `parent,x,y` together, and add/delete pairs cancel with adds parented to a cancelled room. Discards settle silently, are never posted, retried or revived, leave no history step and no unconfirmed work; in-flight, meta, clear and batch ops are untouched, peer ops never discard ours, and a discarded undo keeps its source step. No op, wire, SSE or storage change; client queue names follow the glossary. Added [ARCH-11] and the §TERM outbox row; reworded [UI-70], [UNDO-3]; added [SYNC-16] to [SYNC-16h], [UNDO-16], [UNDO-16b], [UI-78].
- v0.83: touch-only members can zoom from the tool bar. Buttons named `zoom +` and `zoom -` sit immediately left of `reset zoom` and multiply the view by 1.25 and 0.8 around the canvas centre; zoom, including wheel zoom, stays within 0.1 and 8. Wheel zoom and reset zoom are unchanged. Gesture-based and bespoke touch-only controls remain non-goals, but ordinary toolbar controls usable by mouse and touch are in scope. No op, wire or storage change. Narrowed the mobile/touch non-goal; added [UI-77], [UI-77b], [UI-77c].
- v0.82: a single-finger touch press on the canvas acts like a left mouse press, so the board's tools and gestures work under Chrome's device toolbar. The canvas opts out of the browser's touch panning and zooming, which used to cancel the pointer stream mid-drag; taps still select, the pan tool still pans, and an empty-board drag still marquee-selects. Double-tap, pinch zoom, phone-width layout and the rest of mobile support stay non-goals. No op, wire or storage change. Narrowed the mobile/touch non-goal; added [UI-76].
- v0.81: a placement's selection is taken at the action, not when the server answers the op. [UI-24k] now names the op's answer as well as any `add` event, [UI-24l] names the answer and keeps the [UI-24n] restore as the only exception, and [UI-24r] makes a later placement supersede an earlier one while its op is unanswered. The scenarios that let the HTTP answer drive the selection were corrected to hold the op request, so a multi-POI placement and a room placement now pin the behavior. No op, wire or storage change. Reworded [UI-24k], [UI-24l]; added [UI-24r].
- v0.80: a placement selects the object at the action, not at its echo. Tool placements, pastes and duplicates show their adds as previews and take the selection at the action; an image drop or Ctrl+V shows a client-only placeholder with the final image's id and box, selected from the drop or keypress and movable while it uploads, with the add using its moved box. Echoes, including another member's, never change the selection. An image placeholder counts as unconfirmed work from the drop or keypress; when its add op is issued the placeholder and the op are two chip units, while the object shows one changed mark. Failure, loss, refusal, undo or deletion restores the replaced selection if the add still owns it. Delete/Backspace and resizing on a placeholder are inert in this change. No op, wire or storage change. Reworded [UI-5], [UI-5b], [UI-5c], [UI-24b], [UI-34h], [UI-48e], [UI-73], [UI-74], [UI-74b]; tombstoned [UI-75] to [UI-75d]; added [UI-5d] to [UI-5g], [UI-24k] to [UI-24q], [UI-70c], [UI-70d], [UI-71f], [UI-71g], [UI-74e].
- v0.79: an adding action no longer overrides a selection the member made while waiting for it. Before, on a slow connection, every echoed placement, paste, duplicate or image took the selection, even after the member had selected something else. Now the objects an adding action adds become the selection on echo only if the member has not selected, shift-selected, marquee-selected or deselected anything since the action, and only if it is this seat's newest adding action, so a run of placements no longer moves the selection through each one as they are confirmed. For an image, the action counts from the drop or Ctrl+V, so the upload is included. Deleting the selection does not count as changing it. Undo and redo still never select. A dropped image's selection on echo is now stated. A placed note's page still opens at placement. No op, wire or storage change. Reworded [UI-5b], [UI-24b], [UI-34h], [UI-48e]; added [UI-5c], [UI-75] to [UI-75d].
- v0.78: a seat shows which of its work the server has not confirmed. Once an op has gone 500 ms without its echo or refusal, every object it adds or updates is drawn faded with an amber dashed outline, and every object it deletes, including the children of a deleted room, becomes a faint ghost with a red dashed outline until the delete is echoed or refused. Held note text marks its note the same way. Marks go without animation as soon as nothing unconfirmed touches the object. A status chip in the top bar reads "N unconfirmed", counting unconfirmed ops including meta ops but not held text; it stays while edits are paused and never repeats the banner's offline message. A healthy network shows nothing. Only the 500 ms threshold is normative; the look is reviewed through screenshots. Sync rules are unchanged: when ops are sent, resent or refused, and when edits pause. Known gap: undo, redo, paste and duplicate send their adds without a preview, so the added objects are not drawn, and so not marked, until their echo; an undo or redo that moves an object marks it where it is still drawn. With one op in flight ([SYNC-10]), confirmations queue up behind a slow op, and the marks make that visible. No wire or storage change. Reworded [UI-13]; added [UI-70], [UI-70b], [UI-71] to [UI-71e], [UI-72], [UI-73], [UI-74] to [UI-74d].
- v0.77: a seat resends an op the server never answered (a failed request, no response within the client's timeout, or a 502, 503 or 504 from a gateway without an error code), with the same `op_id` and with `age_ms` on resends only, in order and one op in flight, keeping the op's preview until it is echoed or refused; the server's dedupe applies a resent op once. A `stale_op` answer says the change was not confirmed in time, since the op may already have applied. One unanswered op no longer drops the event stream, so it no longer costs a resync and the undo history; a second in a row still does, and a reopened stream resends at once. Image uploads are not retried. While the stream is disconnected or resyncing, edits are paused and refused with a notice, and the banner and the resyncing indicator say so; a gesture under way is refused at release, note text is held, drawn on the note and committed after the resync, and the chamber name field keeps its text. An op still being resent does not pause edits. Known gap: tabs of one browser share a `client_id`, so another tab sending 16 ops during a resend can push the op out of the [OPS-8] dedupe window and let it apply twice; this is accepted as rare. No wire or storage change. Added [SYNC-13] to [SYNC-13g], [SYNC-14] to [SYNC-14d], [SYNC-15] to [SYNC-15h], [UI-69].
- v0.76: a click on an object a line is attached to hits that object, not the line, beyond the line's drawn end. Before, a line drawn later than a `point` POI covered most of its dot, because a line is hit a few pixels beyond its drawn path, so clicking or dragging a POI used as a line's anchor selected or moved the line. Now, inside the drawn outline of an object a line's end is attached to, a click or press whose nearest point on the drawn line is the line's end at that object hits the object, for any kind of object and whether or not the line is selected. Elsewhere the line is hit as before, so a line drawn inside the room it is attached to can still be clicked along its length, and a line still wins over objects it is not attached to, such as a map image it crosses. The end handles of the one selected line keep their priority, so dragging from an attached end's handle still moves that end. No op, wire or storage change. Added [UI-68], [UI-68b], [UI-68c].
- v0.75: a double-click acts where its second press began, as a click acts where its press began, so it hits what a single click at the same spot would. A double-click whose second press became a drag is no double-click, so dragging a vertex or bend right after clicking it no longer removes it, and dragging a note right after clicking it no longer opens its page. The browser still decides what counts as a double-click. Ops, wire and storage are unchanged. Added [UI-67f], [UI-67g].
- v0.74: a click survives the small movement of a quick press, especially on a touchpad. A left press released no more than 4 CSS pixels from where it began along each axis, at any zoom, is a click acting where the press began. Until the pointer goes farther along either axis, the press moves, resizes and draws nothing, so a quick click no longer nudges the object under it, adds a tiny room or POI, or drops a polygon vertex. Beyond that it is a drag that follows the pointer from the press and never turns back into a click. Panning still follows from the first pixel. Ops, wire and storage are unchanged. Added [UI-67], [UI-67b], [UI-67c], [UI-67d], [UI-67e].
- v0.73: pages no longer flash a fallback face on a repeat visit. Static assets are revalidated instead of refetched: each carries `Cache-Control: no-cache` and a strong `ETag` taken from its bytes, and a matching `If-None-Match` gets 304 with no body. A binary with changed assets therefore serves new tags without any version in the URL, and asset URLs are unchanged. HTML pages stay uncached and unspecified. The landing, join and board pages preload their three faces, and those faces use font-display block; the italic face keeps swap. Preloads and faces are look and feel, checked by unit tests and screenshots, not scenarios. No op, wire body or storage change. Reworded [API-1]; added [API-10], [API-10b], [API-10c], [API-10d].
- v0.72: on a narrow desktop window the top bar and the tool bar wrap onto more rows instead of scrolling sideways out of sight, so from 640 CSS pixels wide every bar control is on screen and uncovered; nothing is promised below 640, and mobile stays a non-goal. Reset zoom and help wrap together, and so do rename, the roster count and the skull, so [UI-50], [UI-52] and [SKULL-4] keep holding. The canvas, the popover, the disconnected banner, the resyncing indicator and the note page start below the bars however many rows they take, instead of at a fixed 88 pixels. The popover stays inside the window and scrolls when taller than the space below the bars. At 800 pixels and wider the board looks as before, which is checked by screenshots. No op, wire or storage change. Added [UI-63], [UI-64], [UI-65], [UI-66], [UI-66b].
- v0.71: the glossary splits the chamber into the shared chamber and one seat's hold on it, names a member's place at a chamber in one browser tab a seat, and defines the board as the chamber one seat shows, so the client's code can be named after them. Wording only: no behavior, wire or storage change. Reworded [SYNC-7], [SYNC-7b], [PRES-8e], [UNDO-1], [UNDO-2], [UNDO-14], [UI-24b].
- v0.70: a polygon with as many vertices as it may have shows no edge handles, as a line with 32 bends shows no span handles; before, they were drawn but could not be grabbed. Its vertex handles stay. For testing, `window.__vtt` exposes the handles drawn for the one selected object. Reworded [UI-13]; added [UI-28d].
- v0.69: the grid square becomes a fixed unit of the world, 10 world units, and the per-chamber grid period goes from meta, the wire and storage; a `meta` patch carrying `grid_period` is rejected as an unknown field (ADR 0051). At 100% zoom one world unit is 4 CSS pixels, so a square is 40 and sizes read as whole numbers: a default POI is 5 × 5, the room tool's default 40 × 30, and paste and duplicate step one square. A note's `size` is its font size in CSS pixels at 100%, and new notes use 13. A dropped or pasted image starts at its real pixel size at 100%, shrunk to fit 100 units. A line end attaches within half a square. The size readout shows while any object is resized with its handles, images and notes included. The grid group gives way to one `snap to grid` checkbox after the tool buttons. Existing chambers draw about 4× larger and are not migrated. Reworded [OBJ-3], [OBJ-9], [OBJ-9m], [OBJ-10b], [OPS-7], [API-4], [SYNC-2], [LINE-5b], [UI-1b], [UI-8e], [UI-9], [UI-25b], [UI-26c], [UI-31e], [UI-33g], [UI-34f], [UI-48c]; tombstoned [OBJ-3b], [OPS-10i], [UI-49], [UI-49b]; added [UI-62].
- v0.68: the properties popover becomes an inspector with one fixed anatomy for every kind, titled with what it edits (`placing room`, `selected 2 rooms`). The room and POI tools gain a size, in world units, so a click can place a room: with the room tool set to `rect` or `ellipse`, a click on empty board places a room of the tool's size, by default 4 by 3 grid periods, centered on the click with its corner snapped. A click on an object still selects it. Clicks draw a polygon only with `polygon` chosen, so drawing one by clicks now needs that shape picked first. A `rect` POI takes the tool's size, by default half a grid period square as before. A tool's default size follows the grid period until one is typed. Tool sizes are never sent. Layout and look are reviewed through screenshots. No op, wire or storage change. Reworded [UI-26], [UI-27], [UI-33b], [UI-33c]; added [UI-33g], [UI-33h], [UI-60], [UI-61].
- v0.67: a line can be a room's child, so a room takes the lines drawn inside it along when it is deleted, moved, copied or duplicated, as it already did its POIs, notes and images. A line is inside a room when both its ends lie within the room's outline, an attached end counting at its object's center; bends play no part. Like any object, a line is parented by the client when it is drawn, dropped, pasted or duplicated, and also when one of its ends is released; editing a bend never reparents it, and moving an attached object sends no line op, so it never reparents one either. A child line's anchor is relative to its room, so its Free ends and bends move with the room. A delete converts no end of a line it removes, and undo restores a room's lines after the objects they attach to. `line_cannot_have_parent` goes. Lines stored before this change stay world-parented until a member moves or edits them (ADR 0050). Reworded [ARCH-10], [LINE-6], [UNDO-7d], [API-4]; withdrew [LINE-1], [OPS-10w]; added [ROOM-2b], [LINE-4e], [LINE-7], [LINE-7b].
- v0.66: lines become a light diagramming tool. A line is a smooth centripetal Catmull-Rom curve from its first end through an ordered list of optional bends to its last end, and a straight segment with no bends; the `straight` and `elbow` routes and the route picker go. Dragging with the line tool fits the stroke into its two ends and as few bends as keep the curve within 8 screen pixels of it, so a near-straight drag gives a two-end connector in one gesture; ends attach and snap as before. Bends are edited like polygon vertices (drag a bend, drag a span's middle to insert one, double-click to remove), one `update` per edit. Bends are Free positions relative to the line anchor that never snap: they stay put when an attached object moves, move when the line itself is dragged or group-moved, and are untouched by delete conversions. `weight` (hair, fine, bold) and `dash` (solid, dashed, dotted) replace `width` and `route`. Lines gain the POIs' color input, default swatch and swatch row, with 16 line inks in place of the pastels and their own committed colors, kept apart from those of rooms and POIs; a committed color is stored unless already in its swatch row, preset or not. A new line is fine, solid and #4a4036. Stroke widths and dash patterns are drawn at a constant on-screen size and reviewed through screenshots. An op carrying `width` or `route` is refused, and lines stored before this change load as fine, solid and without bends, so existing elbow lines are drawn straight (ADR 0049). Label stacking is unchanged. Reworded [OBJ-14], [OPS-10x], [UI-8b], [UI-13], [UI-16], [UI-17], [UI-17d], [UI-22], [UI-22c], [UI-33b], [UI-37e], [UI-47], [UI-47d]; withdrew [UI-17b], [UI-17c], [UI-18]; added [OBJ-14c], [LINE-4d], [LINE-6], [UI-16c], [UI-16d], [UI-16e], [UI-22e], [UI-37g], [UI-47e], [UI-53] to [UI-59].
- v0.65: a `rect` POI or image smaller than one grid period along an axis snaps its center, not its top-left corner, to the half-grid along that axis when moved, pasted, duplicated or dropped. The default half-grid POI and small token images therefore stay centered in their cell, as a click already places them. Since v0.63 halved the default POI size, a dragged default POI fell a quarter period off-center. Larger sides, `poly` POIs, drawing, resizing and wall snapping keep their behavior. No op, wire or storage change. Reworded [UI-8c], [UI-8d], [UI-45]; added [UI-8e].
- v0.64: a skull toggle that shows a notice also plays one client-chosen clip from a five-sound built-in bank; a toggle while a clip is playing drops the sound (the notice still shows) and nothing is queued; a no-peer toggle shows no notice and plays no sound. Clips are embedded static assets served by the binary; no dependency, op, snapshot or storage change. Reworded [SKULL-14]; added [SKULL-15] to [SKULL-19].
- v0.63: the new-chamber grid period is 25 units; a click-placed rect POI and a point POI given an outline are half a grid period square; a new note defaults to the 11px label base on the board, while its note page keeps the old 14px text minimum. Ops, wire and storage are unchanged — existing chambers keep their stored grid period and note props. Reworded [OBJ-3], [UI-26], [UI-31e]; added [OBJ-9m], [UI-46o].
- v0.62: the paintbrush tool and its style-copy behavior go; the grid group moves into the tool bar, visibly apart from the tool buttons, and reset zoom moves to the tool bar immediately left of help, which stays at the right end. The roster count and the other bar buttons share one button face. Spacing and text styling are screenshot-reviewed; no wire or storage change. Reworded [UI-1], [UI-35b], [UI-49], [UI-51]; tombstoned [UI-23], [UI-23b], [UI-23c]; added [UI-52].
- v0.61: the grid group gains a visible `grid` section label while keeping its accessible name and the grid field's name, and rename sits visually beside the roster count instead of merely before it in the DOM. Skull stays immediately right of the count ([SKULL-4]); look is reviewed through screenshots. No wire or storage change. Added [UI-49b]; reworded [UI-50].
- v0.60: the top bar groups the grid period field and snap control in one `grid` group, moves rename immediately left of the roster count, and drops the clear control and its confirmation. Skull stays immediately right of the count ([SKULL-4]) and reset zoom stays a separate view control ([UI-1b]); the server still accepts `clear` ops and clients still clear history on a received clear event ([UNDO-12b]). No wire or storage change. Tombstoned [OPS-6b]; added [UI-49], [UI-50], [UI-51].
- v0.59: the board header gains a shared skull beside the roster count. Any member toggles it with a meta op, so the state is persisted, broadcast on SSE and present in later snapshots; old chambers and snapshots without the field read as off, and the store UPSERTs the key on the next meta change (ADR 0048). Each applied toggle adds one randomly phrased notice naming the actor to the existing playful notice stream, with no notice text on the wire, no coalescing, no notice when the actor is absent from peers, and no undo entry. Look is reviewed through screenshots; the canvas watermark, cursor companion, rattle animation and centred banner stay out of scope. Reworded [OPS-7], [SYNC-2], [UNDO-12], [UI-13]; added [SKULL-1] to [SKULL-14].
- v0.58: deleting a room deletes its children in the same op instead of freeing them; the delete event and op-log payload name the deleted children, undo restores them in one batch, and lines attached to any deleted child are freed on the same event. Visually nested rooms stay world-parented and survive. Reworded [LINE-4b], [SYNC-3], [SYNC-11b], [UNDO-14]; withdrew [ROOM-6], [ROOM-6b], [UNDO-7b]; added [ROOM-6c], [ROOM-6d], [ROOM-6e], [LINE-4c], [UNDO-7d] (ADR 0047).
- v0.57: the wordmark is a way back from every page that shows it. Its landing-page form, including beside a freshly revealed obol, and its chamber-login form now link to the landing page as the board's top bar already did. No wire or storage change. Added [UI-32b].
- v0.56: Ctrl/Cmd+D duplicates the selected objects beside the originals, one grid period right and down, without reading or changing the system clipboard. The copy comes from the whole selection: it lands as a paste does, carries a selected room's children, keeps line ends attached within the copy, becomes the selection and is one undo step. Ops, wire and storage are unchanged — duplicate emits the same `add`/`batch` ops as paste. The help lists the shortcut. Reworded [UI-35b]; added [UI-48] to [UI-48g].
- v0.55: swatch rows open with 16 fixed pastel colors in two rows of eight, and recommitting a color already shown no longer moves it. A committed color absent from the row still goes first, with pastels filling the remaining slots; the pastels stay client constants and only committed colors are stored per chamber. Ops and wire are unchanged. Reworded [UI-22], [UI-22b], [UI-22c], [UI-22d]; added [UI-47] to [UI-47d].
- v0.54: clicking the visible `wrap` label while editing a note keeps the text and focus in the page's field instead of restoring the stored text, and still changes `wrap` with one `update`. Ops, wire and storage are unchanged. Added [UI-46n].
- v0.53: the note page is tall enough to read about 25 lines of source at the default font size, so a short character sheet no longer feels cramped, while longer text still scrolls and the page stays viewport-bounded, clamped and independent of the note's box and zoom. Look is reviewed through screenshots. Ops, wire and storage are unchanged. Added [UI-46m].
- v0.52: a note's source opens on its own viewport-bounded page instead of in the popover: double-click, Enter or placing opens it near the note with the caret under a double-click and at the end otherwise, while the board keeps the rendered note selected. The page header holds wrap and close and no title; the popover keeps front, back and delete. Blur outside the page, Esc or close ends the edit and closes the page; header interactions keep the edit active. Look is reviewed through screenshots. Ops, wire and storage are unchanged. Reworded [UI-4], [UI-4b], [UI-24b], [UI-35b], [UI-41], [UI-42], [UI-42b] to [UI-42e], [UI-42g]; withdrew [UI-42f]; added [UI-41c], [UI-46] to [UI-46l].
- v0.51: the popover of one selected note starts at the same top edge as every other popover (88px with the current two 40px bars); [UI-42]'s 60%-of-canvas height and the note editor are unchanged. This is a look fix reviewed through screenshots, with no ops, wire or storage change and no statement IDs added, reworded or withdrawn.
- v0.50: rooms are a backdrop layer. Every room draws before every POI, note, image and line, whatever its `z`; `z` orders rooms among themselves and non-room objects among themselves, with ascending `id` breaking ties in each group. A room's children draw above every room, even when another room has a higher `z`, and a child cannot itself be a room ([ROOM-1b]). The grid is drawn once after all room fills and before every other object, so it stays visible inside rooms with the same period and snapping; no per-room clipped grid passes are needed. Stored `z` values, ops, wire and storage are unchanged. Reworded [ROOM-8], [OBJ-4c], [UI-13]; added [ROOM-8b], [UI-45].
- v0.48: notes read as parchment rather than sticky notes. Note text, on the canvas and in the popover editor, uses the already self-hosted Courier Prime monospace face; the note default fill becomes #f2e3bd, while notes already stored with a color keep it. Look is reviewed through screenshots. Wire and storage are unchanged. Reworded [OBJ-9e], [UI-42]; added [UI-43].
- v0.47: a note's text is edited in its popover, no longer on the board or in a separate reading view. The popover of one selected note follows the selection like the rest of the popover and is 60% as tall as the board's canvas area; a monospace field with the note's source fills the popover's remaining height and scrolls when the text is longer. Selecting a note leaves the keyboard on the board; a click into the field, placing a note, or Enter starts editing. The text is sent as one `update` when the field loses focus, when the selection changes, or on Esc, which returns the keyboard to the board and keeps the note selected. Another member's change never replaces the text being typed, and the edit that ends later wins. Double-clicking a note no longer edits it, and the reading view is withdrawn. Wire and storage are unchanged. Reworded [UI-4], [UI-4b], [UI-13], [UI-24b], [UI-35b]; withdrew [UI-40] to [UI-40g]; added [UI-42] to [UI-42g].
- v0.46: a note can hold a character sheet. Note text is drawn in a monospace font with every space kept, so hand-aligned columns and pipe tables line up. A new `wrap` prop, a checkbox in the popover and part of a note's style, chooses between wrapping at spaces within the box, as notes did, and breaking only where a line ends, so a wide sheet stays intact and its overflow is clipped. A tiny markdown subset is drawn on the canvas: `#` headings, `**bold**` and `---` rules, with `\` to keep a marker as written; nothing else is interpreted, and HTML never is. The editor always shows the source. Existing notes change appearance: they turn monospace, and a line starting `# `, a `**…**` pair or a `---` line in them is now drawn as markup. A per-tab reading view, opened from a selected note's popover, shows the whole text at a readable size, scrolls, and can edit it without resizing the note for everyone. `wrap` is required on the wire like every other prop, so a note add without it is rejected, including one pasted from a copy made before this change; notes stored before this change load with `wrap` on (ADR 0046). Two members editing one note still resolve last-write-wins on the whole text. Reworded [OBJ-9], [OBJ-9c], [UI-12], [UI-13], [UI-23b]; added [OBJ-9e] to [OBJ-9l], [UI-40] to [UI-40g], [UI-41], [UI-41b].
- v0.45: an image carries a label like a room, POI or line, so a map or handout can be captioned on the board. The label is drawn centered just below the image, below the upright box around it when the image is rotated, so it never covers the picture. It is edited in the popover and can be dragged off its default position. `label` is required on image props like on the other labelled kinds, so an image add without it is rejected, including one pasted from a copy made before this change. Images stored before this change load with an empty label (ADR 0045). Reworded [OBJ-10], [OBJ-17], [UI-13], [UI-29]; added [UI-39].
- v0.44: operators can read the server's state through metrics instead of its log. With `metrics.enable` on, a second listener, which binds loopback on port 9464 by default and is never the public one, serves `GET /metrics` in the Prometheus text format: chambers loaded, loads, unloads and evictions, estimated loaded bytes, subscribers, and ops applied, written and lost. Every metric is a server-wide aggregate, so no chamber, obol, member or address can leak through it. The metric names are contract, because dashboards depend on them, unlike log events (ADR 0043). The listener is off by default, and a listener that cannot bind stops startup (ADR 0044). Reworded [ARCH-3], [CONF-3]; added [CONF-5], [CONF-5b], [CONF-5c], [CONF-5d], [CONF-5e], [CONF-6], [CONF-6b], [CONF-6c].
- v0.43: the server log's event catalog leaves the spec. Which events are logged, and their names, levels and fields, live in the code and are tested by its unit tests, so adding or renaming a log line needs no spec change. The spec keeps the log's form, filtering and request ids, what must never be logged, and the operator's right to hear of lost ops: a graceful stop that cannot write acknowledged ops, and a write that drops them, by a permanent failure or because the chamber's directory was removed, are each logged at error with the chamber and the count (ADR 0043). Reworded [PER-7b], [CONF-4f], [CONF-4g]; added [PER-2f]; withdrew [CHAM-1d], [CHAM-4i], [CHAM-4j], [CHAM-4k], [CHAM-4m], [PRES-3b], [PRES-3c], [PER-2d], [PER-4c], [MEM-3c].
- v0.42: the op log is finally truncated. Each client's recent ops for [OPS-8] are stored apart from the op log, so a retry after a restart is still recognized whatever the op log holds, and nothing reads the op log any more. A write truncates it to the newest `op_log_retain` seqs once it holds `max(64, op_log_retain / 10)` more, so deletes come in batches, and each truncation is logged at debug. `op_log_retain` 0 keeps no ops. Databases give freed pages back to the file system, and chambers stored before this change are refused (ADR 0042). Reworded [PER-2c], [PER-4] and [CONF-3]; added [PER-3b], [PER-4b], [PER-4c], [PER-4d].
- v0.41: the server logs through one logger, in logfmt: every line, startup errors included, starts with a UTC timestamp, a level and an event name, member-supplied text is quoted so a line cannot be broken or forged, and `log_level` finally filters what is written. The log goes to standard error. Chamber creation, accepted and refused joins, members appearing and leaving, and accepted renames with the name they replace are logged; a name redrawn on connecting is not a rename. A refused join through a chamber's path names that chamber; one through `POST /join` names the chamber its obol names, if any. Obols, secrets and session cookies are never logged, and neither are client addresses. A write of ops to storage drops to debug, since it fires up to ten times a second per active chamber. Every response names its request with `X-Request-Id`, and every line logged while handling that request carries the id, so a member can report one and an operator can find its lines; an id set by a reverse proxy is kept when well-formed, tying our log to the proxy's, which alone records client addresses (ADR 0040). Reworded [MEM-3c], [PER-2d], [PER-7b]; added [CHAM-1d], [CHAM-3g], [CHAM-4i], [CHAM-4j], [CHAM-4k], [CHAM-4l], [CHAM-4m], [PRES-3b], [PRES-3c], [CONF-4], [CONF-4b], [CONF-4c], [CONF-4d], [CONF-4e], [CONF-4f], [CONF-4g], [API-9], [API-9b], [API-9c].
- v0.40: images snap to the half-grid like POIs, so a map or handout can sit on a grid line or halfway between two, when placed, pasted, moved or resized. Rooms, notes and lines keep the full grid. Reworded [UI-8b], [UI-38c]; added [UI-8d].
- v0.39: the roster moves behind the top bar's count: clicking "N connected" opens the list of names, so the bar stays short however many members are present. The board announces other members joining, leaving and renaming with transient notices, their playful messages picked from built-in lists; a reload or network blip is announced as a leave and a join, with no grace period. Presence notices are kept apart from the other notices, so a member arriving never counts as a refused change. A member's first visit to a chamber is announced under their lost-soul name, followed by a rename once the board applies a remembered or chosen name; naming stays on the board rather than moving into the join forms. The wire is unchanged. Reworded [PRES-2], [UI-13]; added [PRES-2b], [PRES-2c], [PRES-8], [PRES-8b] to [PRES-8e]; withdrew [UI-14e].
- v0.38: an image always keeps its proportions. Its resize handles scale it to its file's aspect ratio, so a picture is never stretched by accident, and an image already stretched takes its true ratio again when next resized. With snapping on, the edge of its longer side snaps to the grid and the other side follows the ratio. The rule lives in the client; the server still accepts any positive size, so the wire is unchanged. Reworded [OBJ-10b], [UI-8b]; added [UI-38], [UI-38b], [UI-38c].
- v0.37: several objects can be selected, moved, copied and deleted together. Shift-click adds or removes an object and a drag on empty board selects by rectangle, so marquee selection leaves the non-goals. Dragging a selected object moves the whole selection: the dragged object snaps and the rest keep their places around it. A copy holds the whole selection, and lines between copied objects stay attached to the pasted copies (ADR 0037). Every action of several ops now goes as one `batch` op, applied all or nothing as one `seq`, so other members see a group change land at once and an undo is never left half done; an op naming an object deleted meanwhile is skipped rather than failing the batch (ADR 0038). The op body limit rises to 256 KiB so a large group fits in one batch. Reworded [OPS-1], [SYNC-3], [SYNC-8], [UNDO-14], [API-2], [MEM-1b], [UI-7], [UI-7b], [UI-24f], [UI-24j], [UI-34], [UI-34c], [UI-34d], [UI-34e], [UI-34f], [UI-34h], [UI-34j], [UI-34n]; added [OPS-12], [OPS-12b] to [OPS-12f], [SYNC-11], [SYNC-11b], [SYNC-12], [UNDO-15], [UI-7d], [UI-34o], [UI-34p], [UI-36], [UI-36b], [UI-37], [UI-37b] to [UI-37f].
- v0.36: an image can be pasted, so a part of a module grabbed with a screenshot tool goes straight onto the board without saving a file to drop. Ctrl/Cmd+V takes an image from the system clipboard, centered on the pointer as a paste is. A copied object now goes to the system clipboard too, so whichever was copied last is what Ctrl/Cmd+V pastes, and the in-tab copy of v0.31 would have competed with it. The copy now outlasts a reload and reaches other chambers; an image's file is stored only in its own chamber, so a copy holding one is refused elsewhere (ADR 0036). Reworded [UI-34], [UI-34c], [UI-34g], [UI-35]; withdrew [UI-34b]; added [UI-5b], [UI-34m], [UI-34n].
- v0.35: since v0.34 a room's props and a POI's props share their names, so an `update` patch no longer shows which kind it patches, and the server had to find out from its own state before it could read the props. An `update` now names the object's `kind`, and one that names the wrong kind is rejected, so each op says what it changes. Reworded [API-2], [API-4]; added [OPS-3c], [OPS-11].
- v0.34: shapes and POIs were two kinds of labelled, colored mark that differed mostly in name. The `shape` kind goes, and a POI takes an outline: a `point`, a `rect`, as POIs are now, or a `poly` drawn like a room. Ellipse and rotated marks go with shapes. POIs snap to the half-grid, so a POI can sit in the middle of a cell, on a grid line, or on a corner. Stored shapes are dev data and are not migrated (ADR 0034). Reworded [OBJ-5], [OBJ-6], [OBJ-15], [OBJ-17], [ROOM-10b], [OPS-10n], [OPS-10z], [UI-1], [UI-2], [UI-2b], [UI-2c], [UI-2d], [UI-8b], [UI-13], [UI-15], [UI-15b], [UI-23b], [UI-24c], [UI-24f], [UI-24g], [UI-24h], [UI-25], [UI-25b], [UI-26], [UI-26b], [UI-26c], [UI-26d], [UI-26e], [UI-27], [UI-27b], [UI-28], [UI-28b], [UI-29], [UI-31], [UI-33], [UI-33b], [UI-33f]; withdrew [OBJ-8]; added [OBJ-15b], [UI-8c], [UI-26h], [UI-31d], [UI-31e].
- v0.33: the toolbar holds tools and help, not history. The undo and redo buttons go, since the keyboard shortcuts are how undo is reached in practice, and a help button opens a list of every shortcut and explains that images arrive by dropping a file, which nothing on screen showed. Reworded [UNDO-13], [UI-1e]; added [UI-35], [UI-35b].
- v0.32: the triangle and hex presets were two fixed polygons in a list that had no way to ask for a polygon. They are withdrawn from the `shape` enum, and the shape picker offers `polygon` in their place: picking it turns a rect or ellipse into an editable polygon through its outline, and a placing tool set to it drags out a four-cornered polygon. Stored triangles and hexes are not migrated (ADR 0033). Reworded [OBJ-7], [ROOM-10b], [UI-2c]; added [UI-2d], [UI-33f].
- v0.31: an object can be copied and pasted, so a repeated room, token or note need not be redrawn. Ctrl/Cmd+C keeps one selected object in the tab, a room with its contents, and Ctrl/Cmd+V adds a copy centered on the pointer as a drop would place it. A pasted line comes detached, since ends left on the original's objects would pin it in place. The copy never leaves the tab, so pasting into another chamber, and copying several objects at once, are left out. Added [UI-34] to [UI-34l].
- v0.30: the landing page opened on a chamber-name box, and only the button below it said the box was for creating a chamber. Creating now takes one button, and the page names the chamber at random so that nobody collects a pile of "Untitled chamber"s; a name is easy to change inside. The server's default for an unnamed chamber is unchanged. Added [UI-10d].
- v0.29: a placing tool shows its options before anything is placed, so a room, shape, POI or line comes out shaped, colored and routed as wanted instead of being fixed up afterwards. The options take the popover's place while the tool is active, hold for the tab until changed, and stay apart from the selection's properties. Reworded [UI-22d]; added [UI-33], [UI-33b], [UI-33c], [UI-33d], [UI-33e].
- v0.28: the toolbar gets quicker to drive. "Feature" read as a software word, so the marker becomes a POI (point of interest), on the wire and in storage too; stored chambers holding features are dev data and are not migrated (ADR 0032). The image tool goes, since images arrive by dropping a file. The tools are reordered and gain keys, `1` `2` `3` for pan, select and room and `Q` `W` `E` for POI, note and line, shown on their buttons. Right-drag pans, Backspace deletes like Delete, and holding Shift replaces the keep-tool toggle. Reworded [OBJ-5b], [OBJ-6], [OBJ-15], [OBJ-17], [OPS-10j], [UI-1], [UI-1c], [UI-7b], [UI-13], [UI-23b], [UI-24f], [UI-24g], [UI-24h], [UI-26] to [UI-26g], [UI-29], [UI-31]; withdrew [UI-24i]; added [UI-1d], [UI-1e], [UI-24j].
- v0.27: the board drops its share panel, since the browser's address bar already holds the chamber URL, and gains a way back: the wordmark in the top bar links to the landing page. The swatch row offers the selected kind's default color, so a recolored object can be returned to it. Withdrew [UI-10]; added [UI-22d], [UI-32].
- v0.26: undo never overwrites another member's edit. A step that another client has touched since, on any object it changed or through `effects`, is discarded with a notice when undone or redone instead of being merged field by field. This removes the conditional re-parent and re-attach rules, whose checks ran a round trip before their ops landed and overwrote edits made in between, and it removes the question of what redo does with them. Reworded [UNDO-6], [UNDO-7b], [UNDO-7c]; withdrew [UNDO-10]; added [UNDO-14], [UNDO-14b], [UNDO-14c].
- v0.25: a feature snapped to a wall belongs to the room whose wall it snapped to. On a wall shared with a smaller room, the point it lands on lies in both, and the smallest-room rule would have handed a door aimed at one room to the other. Reworded [UI-26c]; added [UI-26g].
- v0.24: wall snapping reaches only 0.4 of a grid period, less than half a cell, so a feature in the cell beside a wall stays on the grid and features can be placed along walls; a click near a wall still lands on it. A dragged feature shows where it will land, wall included. Reworded [UI-26c]; added [UI-26f].
- v0.23: features snap to room walls, so a door can be dropped on a wall without precise aiming. A feature placed or dropped within one grid period of a room's outline is centered on it, at the outline point nearest the grid, and parented to that room; on a tie, a room the feature was dropped inside wins, then the topmost. Shapes do not snap features, snapping off turns it off, and a resized room does not carry its features along its walls. Added [UI-26c], [UI-26d], [UI-26e].
- v0.22: placing tools become one-shot, as in diagram tools. After a tool places an object, or a click with it selects one, the select tool comes back, so a just-placed object can be dragged into position at once instead of starting another; a keep-tool toggle restores repeated placement. Withdrew [UI-24]; added [UI-24g], [UI-24h], [UI-24i].
- v0.21: doors and corridors stop being special. A door becomes a feature: an ordinary object, a small colored square with a label, that can stand in a room or outside one, and is selected, moved and deleted like any object. A corridor becomes a line: two ends, each Free or attached to a whole object, drawn `straight` or `elbow` between the objects' centers and clipped at their outlines, with a label. A passage is drawn as a room, and rooms and shapes can be drawn as polygons whose vertices are moved, added and removed. The server no longer holds wall geometry, an object delete is the only op that converts line ends, and no `update` carries `effects` (ADR 0030, superseding 0027, 0028 and 0029). Clicks hit and contain by the drawn outline. Labels are edited in the popover and can be dragged off their default position. Reworded [OBJ-5b], [OBJ-6], [OBJ-7], [OBJ-8], [ROOM-10b], [OPS-10j], [OPS-10n], [SYNC-3], [UNDO-7c], [API-4], [UI-1], [UI-8b], [UI-13], [UI-15b], [UI-16], [UI-17], [UI-17b], [UI-17c], [UI-18], [UI-23b], [UI-24c], [UI-24e], [UI-24f]; withdrew [ARCH-8], [OBJ-11], [OBJ-11b], [OBJ-12], [OBJ-12b], [ROOM-10], [ROOM-10c], [ROOM-10d], [ROOM-10e], [ROOM-11b], [ROOM-11c], [ROOM-12b], [ROOM-12c], [ROOM-12d], [ROOM-13], [ROOM-14], every [CORR] ID, [OPS-10c], [OPS-10d], [OPS-10k], [OPS-10m], [OPS-10p], [OPS-10u], [OPS-10v], [UI-3], [UI-3b], [UI-6], [UI-6b], [UI-6c], [UI-16b], [UI-18b], [UI-19], [UI-20], [UI-21], [UI-21b]; added [ARCH-10], [OBJ-14], [OBJ-14b], [OBJ-15], [OBJ-16], [OBJ-17], [ROOM-10f], [LINE-1], [LINE-2], [LINE-3], [LINE-3b], [LINE-4], [LINE-4b], [LINE-5], [LINE-5b], [LINE-5c], [OPS-10w], [OPS-10x], [OPS-10y], [OPS-10z], [UI-2c], [UI-7c], [UI-17e], [UI-26], [UI-26b], [UI-27], [UI-27b], [UI-27c], [UI-27d], [UI-28], [UI-28b], [UI-28c], [UI-29], [UI-30], [UI-30b], [UI-30c], [UI-31], [UI-31b], [UI-31c].
- v0.20: mapping gets faster and more abstract. Corridors gain a `route`: `straight` and `elbow` connectors hold only their two ends and the client derives the elbow path, while `manual` keeps hand-placed points (ADR 0029). A corridor end can attach to a door; removing the door turns those ends into wall attachments, carried as `effects` on the room's `update` (ADR 0027). Doors land where they are clicked, can be dragged around corners, carry an optional label, and sit at any angle on an ellipse, so an ellipse side may hold several doors (ADR 0028). Doors that look alike nearby show their room's label. The board gains inline label editing, a per-chamber color history, a paintbrush tool, placing tools that select instead of creating strays, and a size readout in world units while a room or shape is drawn or resized. Reworded [OBJ-11], [OBJ-12], [ROOM-10d], [ROOM-11c], [ROOM-12b], [ROOM-13], [SYNC-3], [API-4], [UI-1], [UI-6], [UI-13]; withdrew [ROOM-12], [OPS-10e]; added [OBJ-12b], [ROOM-10e], [ROOM-12c], [ROOM-12d], [CORR-7], [CORR-7b], [CORR-8], [CORR-8b], [OPS-10u], [OPS-10v], [UI-6c], [UI-16], [UI-16b], [UI-17], [UI-17b], [UI-17c], [UI-17d], [UI-18], [UI-18b], [UI-19], [UI-20], [UI-21], [UI-21b], [UI-22], [UI-22b], [UI-22c], [UI-23], [UI-23b], [UI-23c], [UI-24], [UI-24b], [UI-24c], [UI-24d], [UI-24e], [UI-24f], [UI-25], [UI-25b], [UI-25c], [UI-25d].
- v0.19: rooms and shapes are drawn by their `shape` outline, room labels are drawn, and images are drawn from their files; the render list exposes outlines and labels so they can be checked. Reworded [UI-13]; added [UI-15], [UI-15b], [UI-15c].
- v0.18: a visitor on one chamber's join form expects to enter that chamber, but `POST /join` admits to whichever chamber the obol names. The join form now posts to `POST /c/{id}/join`, which refuses an obol for any other chamber; `POST /join` stays for the landing page, which has only the obol (ADR 0026). Reworded [API-1], [API-8]; added [CHAM-4h].
- v0.17: grid snapping covers every object, not only rooms and shapes, so notes and images also snap when created, moved or resized. Reworded [UI-8b].
- v0.16: a `color` prop is limited to `#rrggbb`. The server accepted any string, and a client that passed it to a style could be made to fetch a URL; clients still treat the value as untrusted. Added [OBJ-13] and [OPS-10t].
- v0.15: display names are unique among connected members, ignoring case. Presence is the only place names meet, so a stored member list is not needed: a rename to a taken name is refused, and a member returning under a name taken meanwhile is connected as a fresh lost soul. A lost soul's suffix is 4 random characters, redrawn while taken, instead of the lowest free number, which two simultaneous joins could both take. Reworded [CHAM-4f], [UI-14], [UI-14b], [API-4]; withdrew [CHAM-5]; added [CHAM-5b], [CHAM-5c], [CHAM-5d], [UI-14d].
- v0.14: the obol carries its chamber id (`ID-SECRET`), so joining takes the obol alone through `POST /join`; the secret keeps its 9 characters and its hash. The display name moves from the join form to the board: a join is named `Lost soul #N`, the board asks for a name or applies one remembered by the browser, and a rename re-issues the cookie and broadcasts a `rename` presence event. Reworded [CHAM-3], [CHAM-3b], [CHAM-4], [CHAM-4e], [CHAM-6], [SYNC-4], [API-1], [API-8]; withdrew [CHAM-2c]; added [CHAM-3f], [CHAM-4f], [CHAM-4g], [PRES-7], [PRES-7b], [UI-14], [UI-14b], [UI-14c].
- v0.13: the obol shown after creation can be copied with one click, so it is not mistyped when shared. Added [UI-10c].
- v0.12: op dedupe covers only a client's recent ops, at most 16 applied within 2 minutes, instead of the whole retained op log, so its memory no longer grows with `op_log_retain`. Ops carry an optional `age_ms` and are rejected as `stale_op` after a minute, without synchronized clocks. `op_id` is limited to 64 bytes. Reworded [OPS-8] and [PER-4]; added [OPS-8c] and [OPS-10s].
- v0.11: a permanent write failure no longer leaves storage behind memory: the chamber's full state is written from memory, and the op log may keep a gap (ADR 0012). Reworded [PER-2c].
- v0.10: images stream through the core in chunks instead of loading whole, so a fetch costs one chunk of memory (ADR 0010). Reworded [ARCH-3].
- v0.9: a graceful stop that cannot write acknowledged ops exits non-zero and logs the loss, so a supervisor sees it (ADR 0009). Reworded [PER-7]; added [PER-7b].
- v0.8: chamber state is in-memory first with write-behind storage, so an op is acknowledged before it is written. A process crash may lose ops not yet written, leaving a consistent seq prefix; abandoned chambers and graceful stops always flush (ADR 0004). Reworded [PER-2b] and [PER-2c]; added [PER-2d], [PER-2e], and `flush_interval_seconds`.
- v0.7: spec freeze for the BDD suite. Scenarios are authoritative for behavior. Obol stays hashed and is shown once at creation, so the share panel loses it. Drags emit one op on release. Added client-side undo/redo (§UNDO). Room deletes carry server-computed `effects`, so clients no longer duplicate the conversion, and op-log replay was removed. Sessions carry `client_id` and name, last 30 days, and renew on visit. Wall addressing became a literal table, and outlines, anchor, and `t` direction are defined. Validation list and error codes completed. Added `quotas.chambers`, content-hashed images, and seconds-based config knobs. Persistence became a core-owned port. Non-behavioral statements moved to non-goals; test layers reduced to `@http` and `@ui`.
- v0.6: format hardening for the agentic loop: compound IDs split with letter sub-IDs; `Acceptance:` hints; [TRACE-4]; §API IDs; per-quota IDs.
- v0.5: §TRACE became the acceptance-suite contract; `keepalive_seconds` config key.
- v0.4: added §ARCH (hexagonal architecture); sections carry stable codes.
- v0.3: note text wraps/clips; corridors do not rotate; grid period is per-chamber meta; chamber codes match case-insensitively; default bind `0.0.0.0:8080`.
