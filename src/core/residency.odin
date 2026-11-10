package core

import "base:runtime"
import "core:time"

// Rough heap cost of an object or a remembered op beyond its strings: the map slot, the struct,
// and allocator headers. The estimate only has to rank chambers and trip [MEM-4]'s byte limit.
OBJECT_BASE_BYTES :: 256
REMEMBERED_OP_BASE_BYTES :: 64

Residency_Change :: enum {
	loaded,
	unloaded,
	evicted,
}

Clock :: #type proc "contextless" () -> time.Time

Residency_Report :: #type proc(change: Residency_Change, chamber_id: string)

// How long an idle chamber stays loaded ([MEM-3]) and how many loaded chambers and estimated
// bytes the server holds before evicting idle ones ([MEM-4]).
Residency :: struct {
	idle_unload:         time.Duration,
	max_loaded_chambers: int,
	max_loaded_bytes:    int,
	clock:               Clock,
	report:              Residency_Report,
}

// A departing chamber waits for storage to write its ops before it leaves memory, so a reload
// reads everything it acknowledged ([MEM-3b], [PER-2b]).
Departure :: enum {
	none,
	unloading,
	evicting,
}

// Unloads chambers idle past `idle_unload` ([MEM-3]), then evicts the least recently used idle
// chambers while the server is over its limits ([MEM-4]). A chamber with subscribers never
// departs ([MEM-4b]).
sweep_chambers :: proc(chambers: ^Chambers) {
	now := chambers.residency.clock()

	for _, chamber in chambers.loaded {
		forget_expired(&chamber.recent_ops, now, chambers.allocator)

		if chamber.departure == .none && is_idle(chamber) && time.diff(chamber.last_used, now) >= chambers.residency.idle_unload {
			depart(chambers, chamber, .unloading)
		}
	}

	for over_limits(chambers) {
		chamber := least_recently_used_idle(chambers)
		if chamber == nil {
			break
		}

		depart(chambers, chamber, .evicting)
	}

	for chamber := written_departure(chambers); chamber != nil; chamber = written_departure(chambers) {
		unload_chamber(chambers, chamber)
	}
}

estimated_bytes :: proc(chamber: ^Chamber) -> int {
	return chamber.object_bytes + chamber.recent_ops.bytes
}

@(private)
touch_chamber :: proc(chambers: ^Chambers, chamber: ^Chamber) {
	chamber.last_used = chambers.residency.clock()
	chamber.departure = .none
}

@(private)
place_object :: proc(chamber: ^Chamber, object: Object) {
	chamber.objects[object.id] = object
	chamber.object_bytes += object_bytes(object)
}

@(private)
drop_object :: proc(chambers: ^Chambers, chamber: ^Chamber, object: Object) {
	delete_key(&chamber.objects, object.id)
	chamber.object_bytes -= object_bytes(object)
	free_object(object, chambers.allocator)
}

@(private)
object_bytes :: proc(object: Object) -> int {
	bytes := OBJECT_BASE_BYTES + len(object.id) + len(object.parent)

	switch props in object.props {
	case Room_Props:
		bytes += len(props.label) + len(props.color) + len(props.doors) * size_of(Door)

	case Corridor_Props:
		bytes += len(props.points) * size_of(Corridor_Point)
		for point in props.points {
			if attached, is_attached := point.(Attached_Point); is_attached {
				bytes += len(attached.room)
			}
		}

	case Image_Props:
		bytes += len(props.file)

	case Note_Props:
		bytes += len(props.text) + len(props.color)

	case Shape_Props:
		bytes += len(props.color)
	}

	return bytes
}

@(private = "file")
is_idle :: proc(chamber: ^Chamber) -> bool {
	return len(chamber.subscribers) == 0
}

@(private = "file")
depart :: proc(chambers: ^Chambers, chamber: ^Chamber, departure: Departure) {
	chamber.departure = departure
	chambers.storage.request_flush(chambers.storage.user_data)
}

// Chambers already departing are as good as gone, so they do not count against the limits.
@(private = "file")
over_limits :: proc(chambers: ^Chambers) -> bool {
	staying, bytes := 0, 0

	for _, chamber in chambers.loaded {
		if chamber.departure == .none {
			staying += 1
			bytes += estimated_bytes(chamber)
		}
	}

	return staying > chambers.residency.max_loaded_chambers || bytes > chambers.residency.max_loaded_bytes
}

@(private = "file")
least_recently_used_idle :: proc(chambers: ^Chambers) -> (oldest: ^Chamber) {
	for _, chamber in chambers.loaded {
		if chamber.departure != .none || !is_idle(chamber) {
			continue
		}

		if oldest == nil || time.diff(chamber.last_used, oldest.last_used) > 0 {
			oldest = chamber
		}
	}

	return oldest
}

@(private = "file")
written_departure :: proc(chambers: ^Chambers) -> ^Chamber {
	for _, chamber in chambers.loaded {
		if chamber.departure != .none && !chambers.storage.has_unwritten_ops(chambers.storage.user_data, chamber.id) {
			return chamber
		}
	}

	return nil
}

@(private = "file")
unload_chamber :: proc(chambers: ^Chambers, chamber: ^Chamber) {
	change := Residency_Change.evicted if chamber.departure == .evicting else Residency_Change.unloaded
	chambers.residency.report(change, chamber.id)

	delete_key(&chambers.loaded, chamber.id)
	destroy_chamber(chamber, chambers.allocator)
}

@(private = "file")
destroy_chamber :: proc(chamber: ^Chamber, allocator: runtime.Allocator) {
	for _, object in chamber.objects {
		free_object(object, allocator)
	}
	delete(chamber.objects)

	recent_ops_destroy(&chamber.recent_ops, allocator)

	for connected in chamber.connected {
		delete(connected.client_id, allocator)
		delete(connected.name, allocator)
	}
	delete(chamber.connected)
	delete(chamber.subscribers)

	delete(chamber.id, allocator)
	delete(chamber.meta.name, allocator)
	free(chamber, allocator)
}
