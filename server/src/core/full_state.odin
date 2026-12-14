package core

import "base:runtime"
import "core:mem/virtual"
import "core:strings"
import "core:sync"

// What storage writes in place of a chamber's stored state once a permanent write failure has
// dropped some of its ops ([PER-2c], [PER-2g]). It never holds revert records, presence or the obol.
Full_State :: struct {
	chamber_id: string,
	meta:       Chamber_Meta,
	seq:        i64,
	objects:    []Object,
	recent_ops: []Applied_Op_Id,
}

// Hands storage the full state of each chamber it wants ([ARCH-17]). Storage is asked after the
// registry lock is released, and each state is copied holding its chamber alone. The hand-over is
// not a use of the chamber, so it neither touches it nor cancels its departure.
hand_over_full_states :: proc(chambers: ^Chambers) {
	for chamber_id in chambers.storage.wanted_full_states(chambers.storage.user_data, context.temp_allocator) {
		hand_over_full_state(chambers, chamber_id)
	}
}

// The state is copied into memory of its own and handed over after the chamber is released, as a
// snapshot is rendered (ADR 0021). A chamber that is not loaded and live is skipped.
@(private = "file")
hand_over_full_state :: proc(chambers: ^Chambers, chamber_id: string) {
	memory: virtual.Arena
	if virtual.arena_init_growing(&memory) != nil {
		return
	}
	defer virtual.arena_destroy(&memory)

	chamber, loaded := pin_loaded(chambers, chamber_id)
	if !loaded {
		return
	}

	sync.lock(&chamber.mutex)
	live := chamber.load_state == .live
	state: Full_State
	if live {
		state = copy_full_state(chamber, virtual.arena_allocator(&memory))
	}
	sync.unlock(&chamber.mutex)
	unpin(chambers, chamber)

	if live {
		chambers.storage.hand_full_state(chambers.storage.user_data, state)
	}
}

// The caller holds the chamber.
@(private = "file")
copy_full_state :: proc(chamber: ^Chamber, allocator: runtime.Allocator) -> Full_State {
	return Full_State {
		chamber_id = strings.clone(chamber.id, allocator),
		meta       = clone_meta(chamber.meta, allocator),
		seq        = chamber.seq,
		objects    = snapshot_objects(chamber, allocator),
		recent_ops = recent_op_ids(&chamber.recent_ops, allocator),
	}
}
