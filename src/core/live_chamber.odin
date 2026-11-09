package core

import "base:runtime"
import "core:strings"

Op_Type :: enum {
	meta,
}

Meta_Patch :: struct {
	name: string,
}

Op :: struct {
	op_id: string,
	type:  Op_Type,
	patch: Meta_Patch,
}

Op_Applied :: struct {
	seq:       i64,
	client_id: string,
	op:        Op,
}

Op_Rejection :: enum {
	none,
	invalid_name,
}

Peer :: struct {
	client_id: string,
	name:      string,
}

Presence_Status :: enum {
	join,
	leave,
}

Presence_Update :: struct {
	status:    Presence_Status,
	client_id: string,
	name:      string,
	count:     int,
}

Snapshot :: struct {
	client_id: string,
	meta:      Chamber_Meta,
	seq:       i64,
	peers:     []Peer,
}

Chamber_Event :: union {
	Op_Applied,
	Presence_Update,
}

// deliver runs on the broadcasting call stack, so it must not call unsubscribe
// (or submit_op) synchronously; an adapter defers dropping a subscriber to its loop.
Event_Sink :: struct {
	user_data: rawptr,
	deliver:   proc(user_data: rawptr, event: Chamber_Event),
}

Subscriber :: struct {
	chamber:   ^Chamber,
	client_id: string,
	sink:      Event_Sink,
}

Subscribe_Rejection :: enum {
	none,
	subscriber_limit,
}

@(private)
Connected_Client :: struct {
	using peer:  Peer,
	connections: int,
}

Chamber :: struct {
	using stored: Stored_Chamber,
	subscribers:  [dynamic]^Subscriber,
	connected:    [dynamic]Connected_Client,
}

ensure_chamber_loaded :: proc(chambers: ^Chambers, stored: Stored_Chamber) -> ^Chamber {
	if loaded, hit := chambers.loaded[stored.id]; hit {
		return loaded
	}

	chamber := new(Chamber, chambers.allocator)
	chamber.stored = copy_stored(stored, chambers.allocator)
	chamber.subscribers = make([dynamic]^Subscriber, chambers.allocator)
	chamber.connected = make([dynamic]Connected_Client, chambers.allocator)
	chambers.loaded[chamber.id] = chamber

	return chamber
}

// The snapshot's peers borrow chamber memory and must be rendered before the caller returns to its event loop.
subscribe :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client, sink: Event_Sink, allocator := context.allocator) -> (snapshot: Snapshot, subscriber: ^Subscriber, rejection: Subscribe_Rejection) {
	if len(chamber.subscribers) >= chambers.quotas.subscribers_per_chamber {
		return {}, nil, .subscriber_limit
	}

	subscriber = new(Subscriber, chambers.allocator)
	subscriber^ = Subscriber{chamber, strings.clone(client.client_id, chambers.allocator), sink}
	append(&chamber.subscribers, subscriber)

	first_connection := connect_client(chamber, client, chambers.allocator)

	snapshot = Snapshot {
		client_id = client.client_id,
		meta      = chamber.meta,
		seq       = chamber.seq,
		peers     = snapshot_peers(chamber, allocator),
	}

	if first_connection {
		broadcast_except(chamber, subscriber, presence_update(.join, client.client_id, client.name, chamber))
	}

	return snapshot, subscriber, .none
}

unsubscribe :: proc(chambers: ^Chambers, subscriber: ^Subscriber) {
	chamber := subscriber.chamber

	for candidate, index in chamber.subscribers {
		if candidate == subscriber {
			unordered_remove(&chamber.subscribers, index)
			break
		}
	}

	client_id := subscriber.client_id
	if leaving, last_connection := disconnect_client(chamber, client_id); last_connection {
		broadcast_except(chamber, nil, presence_update(.leave, leaving.client_id, leaving.name, chamber))
		delete(leaving.client_id, chambers.allocator)
		delete(leaving.name, chambers.allocator)
	}

	delete(client_id, chambers.allocator)
	free(subscriber, chambers.allocator)

	if len(chamber.subscribers) == 0 {
		chambers.storage.request_flush(chambers.storage.user_data)
	}
}

submit_op :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client, op: Op) -> (seq: i64, rejection: Op_Rejection) {
	name, name_ok := trimmed_within(op.patch.name, MAX_CHAMBER_NAME_LENGTH)
	if !name_ok {
		return 0, .invalid_name
	}

	delete(chamber.meta.name, chambers.allocator)
	chamber.meta.name = strings.clone(name, chambers.allocator)
	chamber.seq += 1

	applied := Op_Applied {
		seq       = chamber.seq,
		client_id = client.client_id,
		op        = Op{op.op_id, op.type, Meta_Patch{chamber.meta.name}},
	}

	chambers.storage.append_op(chambers.storage.user_data, chamber.id, applied)
	broadcast_except(chamber, nil, applied)

	return chamber.seq, .none
}

@(private)
copy_stored :: proc(stored: Stored_Chamber, allocator: runtime.Allocator) -> Stored_Chamber {
	copied := stored
	copied.id = strings.clone(stored.id, allocator)
	copied.meta.name = strings.clone(stored.meta.name, allocator)

	return copied
}

@(private = "file")
connect_client :: proc(chamber: ^Chamber, client: Client, allocator: runtime.Allocator) -> (first_connection: bool) {
	for &connected in chamber.connected {
		if connected.client_id == client.client_id {
			connected.connections += 1
			return false
		}
	}

	append(&chamber.connected, Connected_Client{Peer{strings.clone(client.client_id, allocator), strings.clone(client.name, allocator)}, 1})

	return true
}

@(private = "file")
disconnect_client :: proc(chamber: ^Chamber, client_id: string) -> (leaving: Peer, last_connection: bool) {
	for &connected, index in chamber.connected {
		if connected.client_id == client_id {
			connected.connections -= 1

			if connected.connections == 0 {
				leaving = connected.peer
				ordered_remove(&chamber.connected, index)
				return leaving, true
			}

			return {}, false
		}
	}

	return {}, false
}

@(private = "file")
snapshot_peers :: proc(chamber: ^Chamber, allocator: runtime.Allocator) -> []Peer {
	peers := make([]Peer, len(chamber.connected), allocator)

	for connected, index in chamber.connected {
		peers[index] = connected.peer
	}

	return peers
}

@(private = "file")
presence_update :: proc(status: Presence_Status, client_id: string, name: string, chamber: ^Chamber) -> Presence_Update {
	return Presence_Update{status, client_id, name, len(chamber.connected)}
}

@(private = "file")
broadcast_except :: proc(chamber: ^Chamber, excluded: ^Subscriber, event: Chamber_Event) {
	for subscriber in chamber.subscribers {
		if subscriber != excluded {
			subscriber.sink.deliver(subscriber.sink.user_data, event)
		}
	}
}
