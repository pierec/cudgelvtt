package core

import "base:runtime"
import "core:strings"

// The ids of the objects that point at one object: its children, or the lines with an end attached
// to it. The ids are the live objects' own strings, so an object leaves every set before it is freed.
@(private)
Id_Set :: map[string]struct{}

@(private)
object_indexes_init :: proc(chamber: ^Chamber, allocator: runtime.Allocator) {
	chamber.children = make(map[string]Id_Set, allocator)
	chamber.attached_lines = make(map[string]Id_Set, allocator)
}

@(private)
object_indexes_destroy :: proc(chamber: ^Chamber, allocator: runtime.Allocator) {
	destroy_index(&chamber.children, allocator)
	destroy_index(&chamber.attached_lines, allocator)
}

// Stores an object the chamber owns, counting it in the estimate and the indexes.
@(private)
place_object :: proc(chambers: ^Chambers, chamber: ^Chamber, object: Object) {
	chamber.objects[object.id] = object
	chamber.object_bytes += object_bytes(object)

	if object.parent != "" {
		link(chambers, &chamber.children, object.parent, object.id)
	}

	if line, is_line := object.props.(Line_Props); is_line {
		for end in line.points {
			if attached, is_attached := end.(Attached_End); is_attached {
				link(chambers, &chamber.attached_lines, attached.object, object.id)
			}
		}
	}
}

// Removes and frees a stored object, taking it out of the estimate and the indexes first.
@(private)
drop_object :: proc(chambers: ^Chambers, chamber: ^Chamber, object: Object) {
	if object.parent != "" {
		unlink(chambers, &chamber.children, object.parent, object.id)
	}

	if line, is_line := object.props.(Line_Props); is_line {
		for end in line.points {
			if attached, is_attached := end.(Attached_End); is_attached {
				unlink(chambers, &chamber.attached_lines, attached.object, object.id)
			}
		}
	}

	delete_key(&chamber.objects, object.id)
	chamber.object_bytes -= object_bytes(object)
	free_object(object, chambers.allocator)
}

// An index owns its keys, since the object a key names may leave before the objects pointing at it.
@(private = "file")
link :: proc(chambers: ^Chambers, index: ^map[string]Id_Set, target: string, id: string) {
	linked, found := &index[target]
	if !found {
		key := strings.clone(target, chambers.allocator)
		index[key] = make(Id_Set, chambers.allocator)
		linked = &index[key]
	}

	linked^[id] = {}
}

@(private = "file")
unlink :: proc(chambers: ^Chambers, index: ^map[string]Id_Set, target: string, id: string) {
	linked, found := &index[target]
	if !found {
		return
	}

	delete_key(linked, id)

	if len(linked^) == 0 {
		key, emptied := delete_key(index, target)
		delete(emptied)
		delete(key, chambers.allocator)
	}
}

@(private = "file")
destroy_index :: proc(index: ^map[string]Id_Set, allocator: runtime.Allocator) {
	for key, linked in index^ {
		delete(linked)
		delete(key, allocator)
	}

	delete(index^)
}
