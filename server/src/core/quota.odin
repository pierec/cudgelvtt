package core

// The quotas the core enforces and the byte estimate they and eviction read are decided here and
// nowhere else ([ARCH-13]). Two limits stay outside: the web adapter stops reading a request body
// past `op_payload_bytes` or `image_bytes`, and storage checks `chamber_images_bytes` where image
// sizes are kept.
Quotas :: struct {
	objects_per_chamber:     int,
	op_payload_bytes:        int,
	image_bytes:             int,
	chamber_images_bytes:    int,
	subscribers_per_chamber: int,
	chambers:                int,
	chamber_state_bytes:     int,
}

// The fixed allowance per object in a chamber's estimated bytes ([MEM-1i]): its map and index
// slots, the struct and allocator headers beyond its strings and arrays. Operators size [MEM-1h]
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

// [SYNC-9c], by the size of the op's event as the installed renderer made it, against the limit
// that renderer names: only the adapter knows what an event becomes on its wire ([ARCH-14]).
@(private)
event_size_rejection :: proc(chambers: ^Chambers, event_bytes: int) -> Op_Rejection {
	if chambers.renderer.render != nil && event_bytes > chambers.renderer.max_op_event_bytes {
		return .event_too_large
	}

	return .none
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

// The bytes of images a chamber may hold ([MEM-1d]), which storage checks where image sizes are kept.
@(private)
chamber_images_quota :: proc(chambers: ^Chambers) -> int {
	return chambers.quotas.chamber_images_bytes
}

// What eviction weighs a chamber by ([MEM-4]): its estimated object bytes and its remembered ops.
// The estimate only has to rank chambers and trip the byte limit.
estimated_bytes :: proc(chamber: ^Chamber) -> int {
	return chamber.object_bytes + chamber.recent_ops.bytes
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

	case Frame_Props:
		bytes += len(props.color) + len(props.label)
	}

	return bytes
}

@(private)
remembered_client_bytes :: proc(client_id: string) -> int {
	return size_of(Client_Recent_Ops) + len(client_id)
}

@(private)
remembered_op_bytes :: proc(op_id: string) -> int {
	return REMEMBERED_OP_BASE_BYTES + len(op_id)
}
