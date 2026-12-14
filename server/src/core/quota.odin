package core

// The quotas the core enforces and the byte estimate they and eviction read are decided here and
// nowhere else ([ARCH-13]). Two limits stay outside: the web adapter stops reading a request body
// past `op_payload_bytes` or `image_bytes`, and storage checks `chamber_images_bytes` where image
// sizes are kept.
Quotas :: struct {
	objects_per_chamber:     int,
	op_payload_bytes:        int,
	image_bytes:             int,
	image_pixels:            int,
	chamber_images_bytes:    int,
	subscribers_per_chamber: int,
	chambers:                int,
	chamber_state_bytes:     int,
	revert_bytes:            int,
}

// The fixed allowance per object in a chamber's estimated bytes ([MEM-1i]): its map and index
// slots, a node in the z index, the struct and allocator headers beyond its strings and arrays. Operators size [MEM-1h]
// against it, so retuning it changes what fits. The scenarios allow 0 to about 1 KiB: 66 notes of
// 253000 characters must fit under the default quota.
OBJECT_ALLOWANCE_BYTES :: 256

// Rough heap cost of a remembered op beyond its op id; it only counts toward eviction ([MEM-4]).
REMEMBERED_OP_BASE_BYTES :: 64

// [MEM-1a], asked at each add, so a batch's adds count one by one.
@(private)
object_quota_rejection :: proc(chambers: ^Chambers, chamber: ^Chamber) -> Op_Rejection {
	if len(chamber.objects) >= chambers.quotas.objects_per_chamber {
		return .object_quota_exceeded
	}

	return .none
}

// Ops that took the chamber's estimated object bytes from `bytes_before` to what they are now stand
// unless they leave it over [MEM-1h] and larger than before ([MEM-1j]), so a chamber already over
// the quota still takes every op that does not grow it ([MEM-1k]).
@(private)
state_quota_rejection :: proc(chambers: ^Chambers, chamber: ^Chamber, bytes_before: int) -> Op_Rejection {
	if chamber.object_bytes > chambers.quotas.chamber_state_bytes && chamber.object_bytes > bytes_before {
		return .state_quota_exceeded
	}

	return .none
}

// A revert leaves the object quota alone until its end state, which it may not leave over the quota
// with more objects than before it ([OPS-16e]), so it can swap objects in a full chamber.
@(private)
revert_object_quota_rejection :: proc(chambers: ^Chambers, chamber: ^Chamber, objects_before: int) -> Op_Rejection {
	objects := len(chamber.objects)
	if objects > chambers.quotas.objects_per_chamber && objects > objects_before {
		return .object_quota_exceeded
	}

	return .none
}

// [SYNC-9c], by the size of the op's event as the installed renderer made it, against the limit
// that renderer names: only the adapter knows what an event becomes on its wire ([ARCH-14]). A
// revert's event is sent whatever its size, so undoing a large change never fails ([SYNC-9d]).
@(private)
event_size_rejection :: proc(chambers: ^Chambers, op_type: Op_Type, event_bytes: int) -> Op_Rejection {
	if op_type != .revert && chambers.renderer.render != nil && event_bytes > chambers.renderer.max_op_event_bytes {
		return .event_too_large
	}

	return .none
}

// [MEM-1l]: while a chamber's revert records are over it, the oldest record goes.
@(private)
revert_records_over_quota :: proc(chambers: ^Chambers, records_bytes: int) -> bool {
	return records_bytes > chambers.quotas.revert_bytes
}

// [MEM-1e].
@(private)
subscriber_quota_rejection :: proc(chambers: ^Chambers, chamber: ^Chamber) -> Subscribe_Rejection {
	if len(chamber.subscribers) >= chambers.quotas.subscribers_per_chamber {
		return .subscriber_limit
	}

	return .none
}

// [MEM-1f]. The caller holds the registry lock.
@(private)
chamber_quota_reached :: proc(chambers: ^Chambers) -> bool {
	return chambers.count >= chambers.quotas.chambers
}

// [MEM-1c], for an image already read whole.
@(private)
image_size_rejection :: proc(chambers: ^Chambers, content: []byte) -> Image_Rejection {
	if len(content) > chambers.quotas.image_bytes {
		return .too_large
	}

	return .none
}

// [MEM-1p], on an upload's counted size ([MEM-1q]), whose sides are positive. The area is compared
// by division so that a header declaring 4294967295 squared, or a huge limit, cannot overflow.
@(private)
image_pixels_rejection :: proc(chambers: ^Chambers, box: Pixel_Box) -> Image_Rejection {
	limit := chambers.quotas.image_pixels

	if box.width > limit || box.height > limit / box.width {
		return .too_large
	}

	return .none
}

// The bytes of images a chamber may hold ([MEM-1d]), which storage checks where image sizes are kept.
@(private)
chamber_images_quota :: proc(chambers: ^Chambers) -> int {
	return chambers.quotas.chamber_images_bytes
}

// What eviction weighs a chamber by ([MEM-4]): its estimated object bytes, its remembered ops and its
// revert records ([MEM-1o]). The estimate only has to rank chambers and trip the byte limit.
estimated_bytes :: proc(chamber: ^Chamber) -> int {
	return chamber.object_bytes + chamber.recent_ops.bytes + chamber.reverts.bytes
}

// A revert record's weight ([MEM-1m]): one object allowance, plus each object it holds as the
// chamber's estimate counts it, or an allowance and its id for an object that did not exist, so a
// record of an add still weighs something.
@(private)
revert_record_bytes :: proc(objects: []Reverted_Object) -> int {
	bytes := OBJECT_ALLOWANCE_BYTES

	for object in objects {
		if before, existed := object.before.?; existed {
			bytes += object_bytes(before)
		} else {
			bytes += OBJECT_ALLOWANCE_BYTES + len(object.id)
		}
	}

	return bytes
}

// An object's share of the chamber's estimated object bytes ([MEM-1i]).
@(private)
object_bytes :: proc(object: Object) -> int {
	bytes := OBJECT_ALLOWANCE_BYTES + len(object.id) + len(object.parent)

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

	case Hex_Props:
		bytes += len(props.color) + len(props.label)

	case Frame_Props:
		bytes += len(props.color) + len(props.label) + scale_bytes(props.square_scale) + scale_bytes(props.hex_scale)
	}

	return bytes
}

@(private = "file")
scale_bytes :: proc(scale: Maybe(Scale)) -> int {
	carried, is_carried := scale.?

	return len(carried.unit) if is_carried else 0
}

@(private)
remembered_client_bytes :: proc(client_id: string) -> int {
	return size_of(Client_Recent_Ops) + len(client_id)
}

@(private)
remembered_op_bytes :: proc(op_id: string) -> int {
	return REMEMBERED_OP_BASE_BYTES + len(op_id)
}
