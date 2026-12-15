package core

import "base:runtime"
import "core:container/rbtree"
import "core:strings"
import "core:sync"
import "core:time"

Peer :: struct {
	client_id: string,
	name:      string,
}

Presence_Status :: enum {
	join,
	leave,
	rename,
}

Presence_Update :: struct {
	status:    Presence_Status,
	client_id: string,
	name:      string,
	count:     int,
}

// `name` is the one the member is connected under, which differs from their session's when
// another connected member holds that ([CHAM-5d]).
Snapshot :: struct {
	client_id: string,
	name:      string,
	meta:      Chamber_Meta,
	seq:       i64,
	objects:   []Object,
	peers:     []Peer,
}

Chamber_Event :: union {
	Op_Applied,
	Presence_Update,
	Beckon_Sent,
}

// Turns an event into the adapter's own form once, for every sink it reaches ([ARCH-14]); the
// adapter installs it at startup. An op's event is rendered before the op commits, and an op other
// than a revert is rejected when the rendering is larger than `max_op_event_bytes` ([SYNC-9c]); any
// other event is rendered when it first reaches a sink. The core releases the rendering after the last
// delivery, so a sink that keeps it must make it outlive that release. Both run with the chamber
// held, on the thread that acted.
Event_Renderer :: struct {
	render:             proc(event: Chamber_Event) -> (rendered: rawptr, bytes: int),
	release:            proc(rendered: rawptr),
	max_op_event_bytes: int,
}

// Called once, before any thread uses the chambers.
install_event_renderer :: proc(chambers: ^Chambers, renderer: Event_Renderer) {
	chambers.renderer = renderer
}

// deliver runs on the broadcasting call stack with the chamber held, so it must neither block
// nor call back into the core; an adapter queues the event and drops a subscriber later.
// `rendered` is what the installed renderer made of the event, or nil without one.
Event_Sink :: struct {
	user_data: rawptr,
	deliver:   proc(user_data: rawptr, event: Chamber_Event, rendered: rawptr),
}

// One event on its way to a chamber's subscribers, rendered at most once.
@(private)
Broadcast :: struct {
	event:       Chamber_Event,
	is_rendered: bool,
	rendered:    rawptr,
	bytes:       int,
}

Subscriber :: struct {
	chamber:   ^Chamber,
	client_id: string,
	sink:      Event_Sink,
}

Subscribe_Rejection :: enum {
	none,
	subscriber_limit,
	storage_failed,
}

@(private)
Connected_Client :: struct {
	using peer:  Peer,
	connections: int,
}

@(private)
Load_State :: enum {
	loading,
	live,
	failed,
}

// `mutex` guards the chamber's state. `children` and `attached_lines` index `objects` by parent and
// by the object a line end attaches to, so a delete finds what it touches without a scan;
// `z_counts` counts the live objects at each z so the highest is read without a scan ([OBJ-4]), in
// memory only; place_object and drop_object keep the four in step. `reverts` holds what the latest ops changed,
// in memory only ([ARCH-15], [MEM-1n]). `pins` counts the holders, waiters and
// subscribers that keep the chamber in memory; it only leaves zero under the registry lock.
// `resident_bytes` is the estimate a sweep reads for a chamber it finds held, and `swept` belongs
// to the sweep.
Chamber :: struct {
	using stored:   Stored_Chamber,
	objects:        map[string]Object,
	children:       map[string]Id_Set,
	attached_lines: map[string]Id_Set,
	z_counts:       rbtree.Tree(int, int),
	recent_ops:     Recent_Ops,
	reverts:        Revert_Records,
	subscribers:    [dynamic]^Subscriber,
	connected:      [dynamic]Connected_Client,
	last_used:      time.Time,
	departure:      Departure,
	object_bytes:   int,
	mutex:          sync.Mutex,
	load_state:     Load_State,
	pins:           int,
	resident_bytes: int,
	swept:          bool,
}

// Returns the chamber locked, loading it on a miss: until release_chamber the caller alone reads
// and changes it, so it must not wait on a peer while holding it. Only this chamber waits for a
// load or a slow holder. A miss reads the chamber's stored record afresh, so a chamber that left
// memory while a request waited comes back with the seq and meta its last ops wrote, never with
// a copy the request held.
@(private)
hold_chamber :: proc(chambers: ^Chambers, id: string) -> (chamber: ^Chamber, ok: bool) {
	sync.lock(&chambers.mutex)

	loaded, hit := chambers.loaded[id]
	if !hit {
		chamber = place_loading_chamber(chambers, id)
		sync.unlock(&chambers.mutex)

		if !finish_load(chambers, chamber) {
			return nil, false
		}

		return chamber, true
	}

	sync.atomic_add(&loaded.pins, 1)
	sync.unlock(&chambers.mutex)

	sync.lock(&loaded.mutex)
	if loaded.load_state != .live {
		sync.unlock(&loaded.mutex)
		unpin(chambers, loaded)
		return nil, false
	}

	touch_chamber(chambers, loaded)

	return loaded, true
}

@(private)
release_chamber :: proc(chambers: ^Chambers, chamber: ^Chamber) {
	sync.atomic_store(&chamber.resident_bytes, estimated_bytes(chamber))
	sync.unlock(&chamber.mutex)
	unpin(chambers, chamber)
}

@(private)
pin_loaded :: proc(chambers: ^Chambers, id: string) -> (chamber: ^Chamber, hit: bool) {
	sync.lock(&chambers.mutex)
	defer sync.unlock(&chambers.mutex)

	chamber, hit = chambers.loaded[id]
	if hit {
		sync.atomic_add(&chamber.pins, 1)
	}

	return chamber, hit
}

// A chamber whose load failed has already left the registry, so its last pin frees it. The caller
// must have locked the chamber since pinning it, or be its loader: that is what makes
// `load_state` final here. It is read before the pin drops, as the chamber may be freed after.
@(private)
unpin :: proc(chambers: ^Chambers, chamber: ^Chamber) {
	failed := chamber.load_state == .failed

	if sync.atomic_sub(&chamber.pins, 1) == 1 && failed {
		delete(chamber.id, chambers.allocator)
		free(chamber, chambers.allocator)
	}
}

// The caller holds the registry lock. The chamber goes in locked, so requests for it wait for
// the load while requests for other chambers pass.
@(private = "file")
place_loading_chamber :: proc(chambers: ^Chambers, id: string) -> ^Chamber {
	chamber := new(Chamber, chambers.allocator)
	chamber.id = strings.clone(id, chambers.allocator)
	chamber.pins = 1
	sync.lock(&chamber.mutex)

	chambers.loaded[chamber.id] = chamber

	return chamber
}

@(private = "file")
finish_load :: proc(chambers: ^Chambers, chamber: ^Chamber) -> (ok: bool) {
	if load_stored_state(chambers, chamber) {
		chamber.load_state = .live
		touch_chamber(chambers, chamber)
		chambers.residency.report(.loaded, chamber.id)

		return true
	}

	chamber.load_state = .failed
	sync.unlock(&chamber.mutex)

	sync.lock(&chambers.mutex)
	delete_key(&chambers.loaded, chamber.id)
	sync.unlock(&chambers.mutex)

	unpin(chambers, chamber)

	return false
}

@(private = "file")
load_stored_state :: proc(chambers: ^Chambers, chamber: ^Chamber) -> (ok: bool) {
	stored, outcome := chambers.storage.load_chamber(chambers.storage.user_data, chamber.id, context.temp_allocator)
	if outcome != .loaded {
		return false
	}

	now := chambers.clock()
	applied := chambers.storage.load_applied_ops(chambers.storage.user_data, stored.id, time.time_add(now, -RECENT_OP_LIFETIME), context.temp_allocator) or_return
	objects := chambers.storage.load_objects(chambers.storage.user_data, stored.id, context.temp_allocator) or_return

	registered_id := chamber.id
	chamber.stored = stored
	chamber.id = registered_id
	chamber.meta = clone_meta(stored.meta, chambers.allocator)
	chamber.objects = make(map[string]Object, len(objects), chambers.allocator)
	object_indexes_init(chamber, chambers.allocator)
	for object in objects {
		place_object(chambers, chamber, clone_object(object, chambers.allocator))
	}

	recent_ops_init(&chamber.recent_ops, chambers.allocator)
	for id in applied {
		remember_applied(&chamber.recent_ops, id, now, chambers.allocator)
	}

	revert_records_init(&chamber.reverts, chambers.allocator)

	chamber.subscribers = make([dynamic]^Subscriber, chambers.allocator)
	chamber.connected = make([dynamic]Connected_Client, chambers.allocator)

	return true
}

// Takes the chamber's lock itself, loading the chamber on a miss, so the caller must not hold
// the chamber. The lock is released before this returns; the subscriber still pins the chamber.
subscribe :: proc(chambers: ^Chambers, chamber_id: string, client: Client, sink: Event_Sink, allocator := context.allocator) -> (snapshot: Snapshot, subscriber: ^Subscriber, rejection: Subscribe_Rejection) {
	chamber, loaded := hold_chamber(chambers, chamber_id)
	if !loaded {
		return {}, nil, .storage_failed
	}

	snapshot, subscriber, rejection = subscribe_locked(chambers, chamber, client, sink, allocator)
	release_chamber(chambers, chamber)

	return snapshot, subscriber, rejection
}

// The caller holds the chamber. The snapshot is a copy in `allocator`, so the caller can release
// the chamber and render it at leisure; every event after the snapshot's seq reaches the sink
// ([SYNC-2]). The subscriber pins the chamber until it unsubscribes.
@(private)
subscribe_locked :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client, sink: Event_Sink, allocator := context.allocator) -> (snapshot: Snapshot, subscriber: ^Subscriber, rejection: Subscribe_Rejection) {
	if rejection = subscriber_quota_rejection(chambers, chamber); rejection != .none {
		return {}, nil, rejection
	}

	touch_chamber(chambers, chamber)
	sync.atomic_add(&chamber.pins, 1)

	subscriber = new(Subscriber, chambers.allocator)
	subscriber^ = Subscriber{chamber, strings.clone(client.client_id, chambers.allocator), sink}
	append(&chamber.subscribers, subscriber)

	name, first_connection := connect_client(chambers, chamber, client)

	snapshot = Snapshot {
		client_id = strings.clone(client.client_id, allocator),
		name      = strings.clone(name, allocator),
		meta      = clone_meta(chamber.meta, allocator),
		seq       = chamber.seq,
		objects   = snapshot_objects(chamber, allocator),
		peers     = snapshot_peers(chamber, allocator),
	}

	if first_connection {
		broadcast_except(chambers, chamber, subscriber, presence_update(.join, client.client_id, name, chamber))
		report_activity(chambers, .member_present, chamber.id, Peer{client.client_id, name})
	}

	return snapshot, subscriber, .none
}

// Takes the chamber's lock itself, so the caller must not hold the chamber.
unsubscribe :: proc(chambers: ^Chambers, subscriber: ^Subscriber) {
	chamber := subscriber.chamber

	sync.lock(&chamber.mutex)

	for candidate, index in chamber.subscribers {
		if candidate == subscriber {
			unordered_remove(&chamber.subscribers, index)
			break
		}
	}

	client_id := subscriber.client_id
	if leaving, last_connection := disconnect_client(chamber, client_id); last_connection {
		broadcast_except(chambers, chamber, nil, presence_update(.leave, leaving.client_id, leaving.name, chamber))
		report_activity(chambers, .member_absent, chamber.id, leaving)
		delete(leaving.client_id, chambers.allocator)
		delete(leaving.name, chambers.allocator)
	}

	delete(client_id, chambers.allocator)
	free(subscriber, chambers.allocator)
	touch_chamber(chambers, chamber)
	idle := len(chamber.subscribers) == 0

	release_chamber(chambers, chamber)

	if idle {
		chambers.storage.request_flush(chambers.storage.user_data)
	}
}

@(private)
copy_stored :: proc(stored: Stored_Chamber, allocator: runtime.Allocator) -> Stored_Chamber {
	copied := stored
	copied.id = strings.clone(stored.id, allocator)
	copied.meta = clone_meta(stored.meta, allocator)

	return copied
}

// A member whose name another connected member holds enters under a fresh lost soul ([CHAM-5d]);
// the same member's other connections keep the name they hold.
@(private = "file")
connect_client :: proc(chambers: ^Chambers, chamber: ^Chamber, client: Client) -> (name: string, first_connection: bool) {
	for &connected in chamber.connected {
		if connected.client_id == client.client_id {
			connected.connections += 1
			return connected.name, false
		}
	}

	if is_name_held_by_another(chamber, client.name, client.client_id) {
		name = draw_lost_soul(chambers.random_bytes, chamber, chambers.allocator)
	} else {
		name = strings.clone(client.name, chambers.allocator)
	}

	append(&chamber.connected, Connected_Client{Peer{strings.clone(client.client_id, chambers.allocator), name}, 1})

	return name, true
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

// The caller holds the chamber; a member connected on several streams is renamed on all of them.
@(private)
rename_connected :: proc(chambers: ^Chambers, chamber: ^Chamber, renamed: Client) {
	for &connected in chamber.connected {
		if connected.client_id == renamed.client_id {
			delete(connected.name, chambers.allocator)
			connected.name = strings.clone(renamed.name, chambers.allocator)
			broadcast_except(chambers, chamber, nil, presence_update(.rename, renamed.client_id, renamed.name, chamber))
			return
		}
	}
}

@(private = "file")
snapshot_peers :: proc(chamber: ^Chamber, allocator: runtime.Allocator) -> []Peer {
	peers := make([]Peer, len(chamber.connected), allocator)

	for connected, index in chamber.connected {
		peers[index] = Peer{strings.clone(connected.client_id, allocator), strings.clone(connected.name, allocator)}
	}

	return peers
}

@(private)
snapshot_objects :: proc(chamber: ^Chamber, allocator: runtime.Allocator) -> []Object {
	objects := make([dynamic]Object, 0, len(chamber.objects), allocator)

	for _, object in chamber.objects {
		append(&objects, clone_object(object, allocator))
	}

	return objects[:]
}

@(private = "file")
presence_update :: proc(status: Presence_Status, client_id: string, name: string, chamber: ^Chamber) -> Presence_Update {
	return Presence_Update{status, client_id, name, len(chamber.connected)}
}

@(private)
broadcast_except :: proc(chambers: ^Chambers, chamber: ^Chamber, excluded: ^Subscriber, event: Chamber_Event) {
	broadcast := Broadcast{event = event}
	defer end_broadcast(chambers, &broadcast)

	deliver_except(chambers, chamber, excluded, &broadcast)
}

@(private)
deliver_except :: proc(chambers: ^Chambers, chamber: ^Chamber, excluded: ^Subscriber, broadcast: ^Broadcast) {
	for subscriber in chamber.subscribers {
		if subscriber != excluded {
			deliver_broadcast(chambers, broadcast, subscriber.sink)
		}
	}
}

@(private)
deliver_broadcast :: proc(chambers: ^Chambers, broadcast: ^Broadcast, sink: Event_Sink) {
	render_broadcast(chambers, broadcast)
	sink.deliver(sink.user_data, broadcast.event, broadcast.rendered)
}

@(private)
render_broadcast :: proc(chambers: ^Chambers, broadcast: ^Broadcast) {
	if broadcast.is_rendered {
		return
	}

	broadcast.is_rendered = true
	if chambers.renderer.render != nil {
		broadcast.rendered, broadcast.bytes = chambers.renderer.render(broadcast.event)
	}
}

@(private)
end_broadcast :: proc(chambers: ^Chambers, broadcast: ^Broadcast) {
	if broadcast.is_rendered && chambers.renderer.release != nil {
		chambers.renderer.release(broadcast.rendered)
	}

	broadcast.is_rendered = false
	broadcast.rendered = nil
}
