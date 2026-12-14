package core

import "base:runtime"
import "core:fmt"
import "core:sync"
import "core:testing"
import "core:thread"
import "core:time"

SHARED_CHAMBER_IDS :: [2]string{"CHAMBERA", "CHAMBERB"}
OPS_PER_MEMBER :: 400
MEMBERS_PER_CHAMBER :: 2

// Storage that remembers each chamber's written seqs, so a chamber the sweep unloads mid-test
// comes back where it left off.
Shared_Storage :: struct {
	mutex: sync.Mutex,
	seqs:  [2][dynamic]i64,
}

shared_slot :: proc(chamber_id: string) -> int {
	for id, slot in SHARED_CHAMBER_IDS {
		if id == chamber_id {
			return slot
		}
	}

	return -1
}

shared_load :: proc(user_data: rawptr, id: string, _: runtime.Allocator) -> (Stored_Chamber, Chamber_Load) {
	storage := (^Shared_Storage)(user_data)
	slot := shared_slot(id)
	if slot < 0 {
		return {}, .unknown
	}

	sync.lock(&storage.mutex)
	defer sync.unlock(&storage.mutex)

	written := storage.seqs[slot][:]

	return Stored_Chamber{id = id, seq = written[len(written) - 1] if len(written) > 0 else 0}, .loaded
}

shared_append :: proc(user_data: rawptr, chamber_id: string, applied: Op_Applied, _: Projection_Change) {
	storage := (^Shared_Storage)(user_data)

	sync.lock(&storage.mutex)
	defer sync.unlock(&storage.mutex)

	append(&storage.seqs[shared_slot(chamber_id)], applied.seq)
}

shared_storage_port :: proc(storage: ^Shared_Storage) -> Storage_Port {
	return Storage_Port {
		user_data = storage,
		count_chambers = proc(_: rawptr) -> (int, bool) {
			return 0, true
		},
		load_chamber = shared_load,
		load_applied_ops = proc(_: rawptr, _: string, _: time.Time, _: runtime.Allocator) -> ([]Applied_Op_Id, bool) {
			return nil, true
		},
		load_objects = proc(_: rawptr, _: string, _: runtime.Allocator) -> ([]Object, bool) {
			return nil, true
		},
		append_op = shared_append,
		request_flush = proc(_: rawptr) {},
		has_unwritten_ops = proc(_: rawptr, _: string) -> bool {
			return false
		},
		wanted_full_states = proc(_: rawptr, _: runtime.Allocator) -> []string {
			return nil
		},
		hand_full_state = proc(_: rawptr, _: Full_State) {},
	}
}

Shared_Work :: struct {
	chambers:   ^Chambers,
	chamber_id: string,
	member:     int,
	finished:   ^bool,
	failures:   int,
	rounds:     int,
}

Seq_Watch :: struct {
	last: i64,
	gaps: int,
}

watch_seq :: proc(user_data: rawptr, event: Chamber_Event, _: rawptr) {
	watch := (^Seq_Watch)(user_data)

	if applied, is_op := event.(Op_Applied); is_op {
		if applied.seq != watch.last + 1 {
			watch.gaps += 1
		}

		watch.last = applied.seq
	}
}

submit_shared_ops :: proc(work: ^Shared_Work) {
	client := Client{work.chamber_id, fmt.aprintf("member-%d", work.member), "Member"}
	defer delete(client.client_id)

	for round in 0 ..< OPS_PER_MEMBER {
		chamber, held := hold_chamber(work.chambers, work.chamber_id)
		if !held {
			work.failures += 1
			continue
		}

		op := Op{op_id = fmt.tprintf("op-%d", round), type = .meta, meta = Meta_Patch{skull = round % 2 == 0}}
		seq, rejection := submit_op(work.chambers, chamber, client, op)
		release_chamber(work.chambers, chamber)

		if rejection != .none || seq == nil {
			work.failures += 1
		}

		free_all(context.temp_allocator)
	}
}

// Each subscription must see every op after its snapshot's seq, in order ([SYNC-2]).
churn_shared_subscription :: proc(work: ^Shared_Work) {
	client := Client{work.chamber_id, "watcher", "Watcher"}

	for !sync.atomic_load(work.finished) {
		chamber, held := hold_chamber(work.chambers, work.chamber_id)
		if !held {
			work.failures += 1
			continue
		}

		watch: Seq_Watch
		snapshot, subscriber, rejection := subscribe(work.chambers, chamber, client, Event_Sink{user_data = &watch, deliver = watch_seq}, context.temp_allocator)
		watch.last = snapshot.seq
		release_chamber(work.chambers, chamber)

		if rejection != .none {
			work.failures += 1
			continue
		}

		thread.yield()
		unsubscribe(work.chambers, subscriber)

		work.failures += watch.gaps
		work.rounds += 1
		free_all(context.temp_allocator)
	}
}

sweep_shared_chambers :: proc(work: ^Shared_Work) {
	for !sync.atomic_load(work.finished) {
		sweep_chambers(work.chambers)
		work.rounds += 1
		free_all(context.temp_allocator)
	}
}

@(test)
chambers_keep_their_order_under_concurrent_members :: proc(t: ^testing.T) {
	storage: Shared_Storage
	defer for seqs in storage.seqs {
		delete(seqs)
	}

	residency := Residency {
		idle_unload         = 0,
		max_loaded_chambers = 64,
		max_loaded_bytes    = 1 << 30,
		clock               = time.now,
		report              = proc(_: Residency_Change, _: string) {},
	}

	chambers: Chambers
	chambers_init(&chambers, shared_storage_port(&storage), Quotas{chambers = 10, subscribers_per_chamber = 2, objects_per_chamber = TEST_OBJECT_QUOTA, chamber_state_bytes = TEST_STATE_QUOTA, revert_bytes = TEST_REVERT_QUOTA}, fixed_random, residency)
	defer delete(chambers.loaded)

	finished: bool
	members: [len(SHARED_CHAMBER_IDS) * MEMBERS_PER_CHAMBER]Shared_Work
	watchers: [len(SHARED_CHAMBER_IDS)]Shared_Work
	sweeper := Shared_Work{chambers = &chambers, finished = &finished}

	member_threads: [len(members)]^thread.Thread
	background: [len(watchers) + 1]^thread.Thread

	for id, slot in SHARED_CHAMBER_IDS {
		watchers[slot] = Shared_Work{chambers = &chambers, chamber_id = id, finished = &finished}
		background[slot] = thread.create_and_start_with_poly_data(&watchers[slot], churn_shared_subscription)

		for member in 0 ..< MEMBERS_PER_CHAMBER {
			index := slot * MEMBERS_PER_CHAMBER + member
			members[index] = Shared_Work{chambers = &chambers, chamber_id = id, member = index}
			member_threads[index] = thread.create_and_start_with_poly_data(&members[index], submit_shared_ops)
		}
	}
	background[len(watchers)] = thread.create_and_start_with_poly_data(&sweeper, sweep_shared_chambers)

	for worker in member_threads {
		thread.join(worker)
		thread.destroy(worker)
	}

	sync.atomic_store(&finished, true)
	for worker in background {
		thread.join(worker)
		thread.destroy(worker)
	}

	for member in members {
		testing.expect_value(t, member.failures, 0)
	}

	for watcher in watchers {
		testing.expect_value(t, watcher.failures, 0)
		testing.expect(t, watcher.rounds > 0)
	}

	for seqs in storage.seqs {
		testing.expect_value(t, len(seqs), MEMBERS_PER_CHAMBER * OPS_PER_MEMBER)

		for seq, index in seqs {
			if seq != i64(index + 1) {
				testing.expectf(t, false, "seq %d written at position %d", seq, index)
				break
			}
		}
	}

	sweep_chambers(&chambers)
	testing.expect_value(t, len(chambers.loaded), 0)
}
