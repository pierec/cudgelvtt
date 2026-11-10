package core

import "base:runtime"
import "core:strings"
import "core:time"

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
	objects:   []Object,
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
	objects:      map[string]Object,
	recent_ops:   Recent_Ops,
	subscribers:  [dynamic]^Subscriber,
	connected:    [dynamic]Connected_Client,
	last_used:    time.Time,
	departure:    Departure,
	object_bytes: int,
}

// A miss reads the chamber's stored record afresh, so a chamber that left memory while a request
// waited comes back with the seq and meta its last ops wrote, never with a copy the request held.
ensure_chamber_loaded :: proc(chambers: ^Chambers, id: string) -> (chamber: ^Chamber, ok: bool) {
	if loaded, hit := chambers.loaded[id]; hit {
		touch_chamber(chambers, loaded)
		return loaded, true
	}

	stored, outcome := chambers.storage.load_chamber(chambers.storage.user_data, id, context.temp_allocator)
	if outcome != .loaded {
		return nil, false
	}

	now := chambers.residency.clock()
	applied := chambers.storage.load_applied_ops(chambers.storage.user_data, stored.id, time.time_add(now, -RECENT_OP_LIFETIME), context.temp_allocator) or_return
	objects := chambers.storage.load_objects(chambers.storage.user_data, stored.id, context.temp_allocator) or_return

	chamber = new(Chamber, chambers.allocator)
	chamber.stored = copy_stored(stored, chambers.allocator)
	chamber.objects = make(map[string]Object, len(objects), chambers.allocator)
	for object in objects {
		place_object(chamber, clone_object(object, chambers.allocator))
	}

	recent_ops_init(&chamber.recent_ops, chambers.allocator)
	for id in applied {
		remember_applied(&chamber.recent_ops, id, now, chambers.allocator)
	}

	chamber.subscribers = make([dynamic]^Subscriber, chambers.allocator)
	chamber.connected = make([dynamic]Connected_Client, chambers.allocator)
	chambers.loaded[chamber.id] = chamber
	touch_chamber(chambers, chamber)
	chambers.residency.report(.loaded, chamber.id)

	return chamber, true
}

// The snapshot's objects and peers borrow chamber memory and must be rendered before the caller returns to its event loop.
subscribe :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client, sink: Event_Sink, allocator := context.allocator) -> (snapshot: Snapshot, subscriber: ^Subscriber, rejection: Subscribe_Rejection) {
	if len(chamber.subscribers) >= chambers.quotas.subscribers_per_chamber {
		return {}, nil, .subscriber_limit
	}

	touch_chamber(chambers, chamber)

	subscriber = new(Subscriber, chambers.allocator)
	subscriber^ = Subscriber{chamber, strings.clone(client.client_id, chambers.allocator), sink}
	append(&chamber.subscribers, subscriber)

	first_connection := connect_client(chamber, client, chambers.allocator)

	snapshot = Snapshot {
		client_id = client.client_id,
		meta      = chamber.meta,
		seq       = chamber.seq,
		objects   = snapshot_objects(chamber, allocator),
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
	touch_chamber(chambers, chamber)

	if len(chamber.subscribers) == 0 {
		chambers.storage.request_flush(chambers.storage.user_data)
	}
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
snapshot_objects :: proc(chamber: ^Chamber, allocator: runtime.Allocator) -> []Object {
	objects := make([dynamic]Object, 0, len(chamber.objects), allocator)

	for _, object in chamber.objects {
		append(&objects, object)
	}

	return objects[:]
}

@(private = "file")
presence_update :: proc(status: Presence_Status, client_id: string, name: string, chamber: ^Chamber) -> Presence_Update {
	return Presence_Update{status, client_id, name, len(chamber.connected)}
}

@(private)
broadcast_except :: proc(chamber: ^Chamber, excluded: ^Subscriber, event: Chamber_Event) {
	for subscriber in chamber.subscribers {
		if subscriber != excluded {
			subscriber.sink.deliver(subscriber.sink.user_data, event)
		}
	}
}
