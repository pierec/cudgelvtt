package core

import "core:math"

// A world box the actor calls attention to ([BECKON-2]): an object's box with its `id`, or a point
// with no `id` and a zero-sized box.
Beckon_Target :: struct {
	id: Maybe(string),
	x:  f64,
	y:  f64,
	w:  f64,
	h:  f64,
}

// `name` is the actor's display name in the roster, never the one its session carries.
Beckon_Sent :: struct {
	client_id: string,
	name:      string,
	target:    Beckon_Target,
}

// A signal kind's member input ([ARCH-3]); a beckon is the only kind.
Beckon :: struct {
	target: Beckon_Target,
}

Signal :: union {
	Beckon,
}

Signal_Rejection :: enum {
	none,
	invalid_payload,
	not_connected,
	storage_failed,
}

// Takes the chamber's lock itself, loading the chamber on a miss, so the caller must not hold
// the chamber.
signal :: proc(chambers: ^Chambers, chamber_id: string, client: Client, incoming: Signal) -> Signal_Rejection {
	chamber, loaded := hold_chamber(chambers, chamber_id)
	if !loaded {
		return .storage_failed
	}

	defer release_chamber(chambers, chamber)

	return signal_locked(chambers, chamber, client, incoming)
}

// The caller holds the chamber. A signal reaches every connection of every other connected member
// and nothing else: it takes no seq and touches neither the chamber's state nor its storage ([BECKON-7]).
@(private)
signal_locked :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client, incoming: Signal) -> Signal_Rejection {
	switch kind in incoming {
	case Beckon:
		if !valid_beckon_target(kind.target) {
			return .invalid_payload
		}

	case:
		return .invalid_payload
	}

	name, connected := connected_name(chamber, client.client_id)
	if !connected {
		return .not_connected
	}

	event: Chamber_Event
	switch kind in incoming {
	case Beckon:
		event = Beckon_Sent{client.client_id, name, kind.target}
	}

	broadcast := Broadcast{event = event}
	defer end_broadcast(chambers, &broadcast)

	for subscriber in chamber.subscribers {
		if subscriber.client_id != client.client_id {
			deliver_broadcast(chambers, &broadcast, subscriber.sink)
		}
	}

	return .none
}

// [BECKON-5]: the id of a target an object names is not checked against the board ([BECKON-5b]).
@(private = "file")
valid_beckon_target :: proc(target: Beckon_Target) -> bool {
	for value in ([]f64{target.x, target.y, target.w, target.h}) {
		if math.is_nan(value) || math.is_inf(value) {
			return false
		}
	}

	if target.w < 0 || target.h < 0 {
		return false
	}

	if id, names_object := target.id.?; names_object {
		return valid_object_id(id)
	}

	return target.w == 0 && target.h == 0
}

@(private = "file")
connected_name :: proc(chamber: ^Chamber, client_id: string) -> (name: string, connected: bool) {
	for member in chamber.connected {
		if member.client_id == client_id {
			return member.name, true
		}
	}

	return "", false
}
