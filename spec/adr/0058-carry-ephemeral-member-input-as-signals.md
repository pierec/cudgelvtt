# 0058. Carry ephemeral member input as signals on their own route

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

A member wants to call the other members' attention to one object, line or point on the board ([BECKON-1]). The call must reach every other member at once, light the target and offer a pan to it ([BECKON-9], [BECKON-11]), yet leave nothing behind: no op, no `seq`, no undo step, nothing in a later snapshot ([BECKON-7]). Today the only client→server channel for board input is an op or meta patch, which the server orders, persists and replays, and which the client's outbox sends one at a time, resends and undoes. The only server→client events are `snapshot`, `op` and `presence` ([SYNC-2] to [SYNC-4]). A beckon therefore changes the wire format: a new route, a new event, and a target shape.

A beckon is unlikely to stay the only input of its kind. Routes could be cut per input type (`/beckon`, then one per future kind) or per delivery contract, the guarantees the server and the client give the input.

A target must let a recipient both light and follow it. Object coordinates are relative to a parent room ([OBJ-2b]) and a line's `x, y, w, h` is a zero-sized anchor ([OBJ-14b]), so an object's stored box is the wrong place to pan to. The recipient may also lack the object, when the actor beckons at an add the server has not applied yet or at an object deleted at the same moment.

## Decision

Cut routes by delivery contract, not by input type. `POST /c/{id}/ops` carries ordered, persisted, undoable ops through the outbox. `POST /c/{id}/signals` carries **signals**: ephemeral member input that is never sequenced, never stored, never retried and never undone. `name` stays apart because it re-issues the session cookie, and `img` because it takes a binary body.

A signal is a typed envelope with the kind's keys nested beside `type`: a beckon is `{"type": "beckon", "target": {id?, x, y, w, h}}` ([API-11], [BECKON-2]). A body that is not an object, a missing, non-string or unknown `type`, a missing key or an extra key is refused 400 `invalid_payload`, as an unknown op type is ([OPS-10o]). A signal carries no id: it is never retried, so nothing needs deduplicating. An accepted signal is answered 200 `{}` ([BECKON-8]).

The core operation is `signal(client, signal) → sent | rejection` over a union of signal kinds, only beckon today ([ARCH-3]). It validates the signal ([BECKON-5]), takes the actor's display name from its roster, and delivers a per-kind core event beside `Op_Applied` and `Presence_Update` ([ARCH-4]) to every subscriber whose client is not the actor's ([BECKON-6], [BECKON-6b]). It touches no stored state, takes no `seq` and reaches no storage port.

Events stay one per kind, as `snapshot`, `op` and `presence` are: the web adapter renders a beckon as an SSE frame `beckon` with data `{client_id, name, target}` and no SSE `id`. The target is the world bounding box the actor's seat draws for the object, a line's drawn path included, with `id`; or a point with no `id` and `w = h = 0` ([BECKON-2]). The server does not check that the id names a live object ([BECKON-5b]). Each recipient composes the notice text from its own board ([BECKON-10b]); an id it lacks degrades to a point at the box's centre ([BECKON-10c]). Follow centres on the sent box, never a box looked up again.

A valid session whose client holds no open stream has no roster name; its beckon is refused with 409 `not_connected` ([BECKON-8b]) rather than 401 `invalid_session`, which would open the rejoin overlay ([CHAM-6b]).

No dependency changes, and the package dependency rule is unchanged.

## Alternatives

- **A route per input type, `POST /c/{id}/beckon`.** The body is a bare target, one level flatter, but every new ephemeral input adds a route, a session guard and a handler with the same contract. Rejected for one route per contract.
- **Carry it in `meta`, as the skull does (ADR 0048).** It would reuse the op channel, but would persist, sequence and replay a transient call. Rejected.
- **Make it an op type.** Same objection, plus undo and outbox rules that must then exclude it, and the outbox's one op in flight would hold a beckon behind a slow op. Rejected.
- **A flat envelope, `{type, id?, x, y, w, h}`.** One level smaller, but the envelope's keys and the kind's mix, a later kind's keys may collide with them, and the exact-key check depends on the kind. Rejected.
- **Refuse an unknown type with 422 `unknown_signal`.** Easier to diagnose, but a new code that breaks with the op precedent. Rejected.
- **One generic SSE `signal` event carrying `type`.** Mirrors the route, but EventSource already dispatches on the event name, and every event so far is named by kind. Rejected.
- **An array of 1 to 100 targets.** Room for a group beckon, but no gesture sends more than one, so the 2-to-100 case would be wire surface nobody exercises. Rejected; a group beckon needs a new record.
- **Send each object's stored `x, y, w, h`.** Wrong for room children and lines. Rejected.
- **Send only the id or the point, resolved by each recipient.** Smaller, but a recipient lacking the object has nowhere to point and follow depends on its state. Rejected.
- **Echo to the actor's own connections with a beckon id to deduplicate.** Would show the beckon in the actor's other tabs, at the cost of an id on the wire. Rejected: the call is for other members.

## Consequences

Signals are cheap, stateless and invisible to storage, persistence tests and undo. A new ephemeral input needs only a new `type`, its statements and its own SSE event. A slow consumer may drop beckon frames like any other; a late joiner or a resyncing seat sees nothing, which is intended. A tab loaded before this route existed gets a 404 and shows "Beckon failed.". The client's in-process `Signal<T>` (ADR 0052) shares the word; the domain meaning is §TERM's. Adding several targets, a sound or text to a beckon later means a new wire shape and a new record. Revisit if members need a beckon history or a beckon that survives a reconnect.
