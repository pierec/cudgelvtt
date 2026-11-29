package core

import "base:runtime"
import "core:sync"
import "core:thread"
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
// departs ([MEM-4b]). The sweep only looks into chambers nobody holds; a held chamber is in use,
// so it stays and counts with the size its last holder left. Departed chambers are reported and
// freed after the registry lock is released, so a large one does not keep the others waiting.
sweep_chambers :: proc(chambers: ^Chambers) {
	for departed in remove_departed_chambers(chambers) {
		chambers.residency.report(departed.change, departed.chamber.id)
		destroy_chamber(departed.chamber, chambers.allocator)
	}
}

Residency_Stats :: struct {
	chambers_loaded: int,
	loaded_bytes:    int,
}

// Reads the registry under its lock alone and each chamber's size from its atomic estimate, so a
// reading never waits for a chamber in use.
residency_stats :: proc(chambers: ^Chambers) -> (stats: Residency_Stats) {
	sync.lock(&chambers.mutex)
	defer sync.unlock(&chambers.mutex)

	stats.chambers_loaded = len(chambers.loaded)
	for _, chamber in chambers.loaded {
		stats.loaded_bytes += sync.atomic_load(&chamber.resident_bytes)
	}

	return stats
}

@(private = "file")
Departed_Chamber :: struct {
	chamber: ^Chamber,
	change:  Residency_Change,
}

@(private = "file")
remove_departed_chambers :: proc(chambers: ^Chambers) -> []Departed_Chamber {
	sync.lock(&chambers.mutex)
	defer sync.unlock(&chambers.mutex)

	take_free_chambers(chambers)
	defer return_swept_chambers(chambers)

	now := chambers.residency.clock()

	for _, chamber in chambers.loaded {
		if !chamber.swept {
			continue
		}

		forget_expired(&chamber.recent_ops, now, chambers.allocator)

		if chamber.departure == .none && can_depart(chamber) && time.diff(chamber.last_used, now) >= chambers.residency.idle_unload {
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

	departed := make([dynamic]Departed_Chamber, context.temp_allocator)
	for chamber := written_departure(chambers); chamber != nil; chamber = written_departure(chambers) {
		append(&departed, unload_chamber(chambers, chamber))
	}

	return departed[:]
}

// A pinned chamber is about to be used, and its holder would cancel the departure.
@(private = "file")
can_depart :: proc(chamber: ^Chamber) -> bool {
	return is_idle(chamber) && sync.atomic_load(&chamber.pins) == 0
}

// Runs the sweep on a thread of its own for the rest of the process.
sweep_start :: proc(chambers: ^Chambers, interval: time.Duration) {
	thread.create_and_start_with_poly_data2(chambers, interval, proc(chambers: ^Chambers, interval: time.Duration) {
		for {
			time.sleep(interval)
			sweep_chambers(chambers)
			free_all(context.temp_allocator)
		}
	}, init_context = context)
}

@(private = "file")
take_free_chambers :: proc(chambers: ^Chambers) {
	for _, chamber in chambers.loaded {
		if !sync.try_lock(&chamber.mutex) {
			continue
		}

		if chamber.load_state == .live {
			chamber.swept = true
		} else {
			sync.unlock(&chamber.mutex)
		}
	}
}

@(private = "file")
return_swept_chambers :: proc(chambers: ^Chambers) {
	for _, chamber in chambers.loaded {
		if chamber.swept {
			chamber.swept = false
			sync.atomic_store(&chamber.resident_bytes, estimated_bytes(chamber))
			sync.unlock(&chamber.mutex)
		}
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
		bytes += len(props.label) + len(props.color) + len(props.points.? or_else nil) * size_of(Vertex)

	case Poi_Props:
		bytes += len(props.label) + len(props.color) + len(props.points.? or_else nil) * size_of(Vertex)

	case Line_Props:
		bytes += len(props.color) + len(props.label) + len(props.points) * size_of(Line_End) + len(props.bends) * size_of(Line_Bend) + len(props.decorations) * size_of(Line_Decoration)
		for end in props.points {
			if attached, is_attached := end.(Attached_End); is_attached {
				bytes += len(attached.object)
			}
		}

	case Image_Props:
		bytes += len(props.file) + len(props.label)

	case Note_Props:
		bytes += len(props.text) + len(props.color)

	case Frame_Props:
		bytes += len(props.color) + len(props.label)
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
		if !chamber.swept {
			staying += 1
			bytes += sync.atomic_load(&chamber.resident_bytes)
			continue
		}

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
		if !chamber.swept || chamber.departure != .none || !can_depart(chamber) {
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
		if !chamber.swept || chamber.departure == .none || sync.atomic_load(&chamber.pins) > 0 {
			continue
		}

		if !chambers.storage.has_unwritten_ops(chambers.storage.user_data, chamber.id) {
			return chamber
		}
	}

	return nil
}

@(private = "file")
unload_chamber :: proc(chambers: ^Chambers, chamber: ^Chamber) -> Departed_Chamber {
	change := Residency_Change.evicted if chamber.departure == .evicting else Residency_Change.unloaded

	delete_key(&chambers.loaded, chamber.id)
	chamber.swept = false
	sync.unlock(&chamber.mutex)

	return Departed_Chamber{chamber, change}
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
