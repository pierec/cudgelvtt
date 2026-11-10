package store

import "base:runtime"
import "core:fmt"
import "core:os"
import "core:path/filepath"
import "core:strings"
import "core:sync"
import "core:thread"
import "core:time"

import "../core"

Pending_Op :: struct {
	chamber_id: string,
	applied:    core.Op_Applied,
	ts:         i64,
}

WRITER_STOP_RETRIES :: 2
WRITER_STOP_RETRY_DELAY :: 100 * time.Millisecond

// Returns false to keep the batch queued for another attempt.
Chamber_Commit :: #type proc(user_data: rawptr, chamber_id: string, batch: []core.Op_Applied, ts: []i64) -> (settled: bool)

Writer :: struct {
	mutex:           sync.Mutex,
	wake:            sync.Cond,
	queue:           [dynamic]Pending_Op,
	flush_requested: bool,
	stopping:        bool,
	interval:        time.Duration,
	thread:          ^thread.Thread,
}

writer_start :: proc(store: ^Store, flush_interval_seconds: f64) {
	store.writer.interval = time.Duration(flush_interval_seconds * f64(time.Second))
	store.writer.queue = make([dynamic]Pending_Op, runtime.heap_allocator())
	store.writer.thread = thread.create_and_start_with_poly_data(store, writer_loop)
}

writer_stop :: proc(store: ^Store) {
	sync.lock(&store.writer.mutex)
	store.writer.stopping = true
	sync.cond_signal(&store.writer.wake)
	sync.unlock(&store.writer.mutex)

	thread.join(store.writer.thread)
	thread.destroy(store.writer.thread)
}

@(private)
append_op :: proc(user_data: rawptr, chamber_id: string, applied: core.Op_Applied) {
	store := (^Store)(user_data)
	pending := pending_op_clone(chamber_id, applied, time.to_unix_seconds(time.now()))

	sync.lock(&store.writer.mutex)
	defer sync.unlock(&store.writer.mutex)

	append(&store.writer.queue, pending)
}

@(private)
pending_op_clone :: proc(chamber_id: string, applied: core.Op_Applied, ts: i64) -> Pending_Op {
	allocator := runtime.heap_allocator()

	return Pending_Op {
		chamber_id = strings.clone(chamber_id, allocator),
		applied = core.Op_Applied {
			seq = applied.seq,
			client_id = strings.clone(applied.client_id, allocator),
			op = core.Op{strings.clone(applied.op.op_id, allocator), applied.op.type, core.Meta_Patch{strings.clone(applied.op.patch.name, allocator)}},
		},
		ts = ts,
	}
}

@(private)
request_flush :: proc(user_data: rawptr) {
	store := (^Store)(user_data)

	sync.lock(&store.writer.mutex)
	defer sync.unlock(&store.writer.mutex)

	store.writer.flush_requested = true
	sync.cond_signal(&store.writer.wake)
}

@(private = "file")
writer_loop :: proc(store: ^Store) {
	pending := make([dynamic]Pending_Op, runtime.heap_allocator())

	for {
		stopping := writer_take(store, &pending)
		writer_pass(&pending, commit_chamber_ops, store)
		free_all(context.temp_allocator)

		if stopping {
			writer_retry_failed(&pending, commit_chamber_ops, store, WRITER_STOP_RETRIES, WRITER_STOP_RETRY_DELAY)
			report_lost_ops(pending[:])
			return
		}
	}
}

@(private = "file")
writer_take :: proc(store: ^Store, pending: ^[dynamic]Pending_Op) -> (stopping: bool) {
	writer := &store.writer

	sync.lock(&writer.mutex)
	defer sync.unlock(&writer.mutex)

	if !writer.flush_requested && !writer.stopping {
		sync.cond_wait_with_timeout(&writer.wake, &writer.mutex, writer.interval)
	}

	writer.flush_requested = false

	append(pending, ..writer.queue[:])
	clear(&writer.queue)

	return writer.stopping
}

// One failing chamber must not delay another, so each pass offers every chamber one attempt.
// A chamber's ops stay queued in seq order until a whole batch commits, which keeps its seq contiguous on disk.
@(private)
writer_pass :: proc(pending: ^[dynamic]Pending_Op, commit: Chamber_Commit, user_data: rawptr) {
	for chamber_id in pending_chamber_ids(pending[:]) {
		batch := make([dynamic]core.Op_Applied, context.temp_allocator)
		ts := make([dynamic]i64, context.temp_allocator)

		for entry in pending {
			if entry.chamber_id == chamber_id {
				append(&batch, entry.applied)
				append(&ts, entry.ts)
			}
		}

		if commit(user_data, chamber_id, batch[:], ts[:]) {
			discard_chamber_ops(pending, chamber_id)
		}
	}
}

@(private)
writer_retry_failed :: proc(pending: ^[dynamic]Pending_Op, commit: Chamber_Commit, user_data: rawptr, retries: int, delay: time.Duration) {
	for _ in 0 ..< retries {
		if len(pending) == 0 {
			return
		}

		time.sleep(delay)
		writer_pass(pending, commit, user_data)
		free_all(context.temp_allocator)
	}
}

@(private = "file")
report_lost_ops :: proc(pending: []Pending_Op) {
	for chamber_id in pending_chamber_ids(pending) {
		lost := 0

		for entry in pending {
			if entry.chamber_id == chamber_id {
				lost += 1
			}
		}

		fmt.eprintfln("event=chamber_ops_lost id=%s count=%d", chamber_id, lost)
	}
}

@(private = "file")
pending_chamber_ids :: proc(pending: []Pending_Op) -> []string {
	ids := make([dynamic]string, context.temp_allocator)

	seen: for entry in pending {
		for id in ids {
			if id == entry.chamber_id {
				continue seen
			}
		}

		append(&ids, strings.clone(entry.chamber_id, context.temp_allocator))
	}

	return ids[:]
}

@(private)
commit_chamber_ops :: proc(user_data: rawptr, chamber_id: string, batch: []core.Op_Applied, ts: []i64) -> (settled: bool) {
	store := (^Store)(user_data)

	if !safe_segment(chamber_id) {
		return false
	}

	db_path, db_path_err := filepath.join({store.chambers_path, chamber_id, CHAMBER_DB_FILE}, context.temp_allocator)
	if db_path_err != nil {
		return false
	}

	if write_chamber_ops(db_path, chamber_id, batch, ts) {
		fmt.printfln("event=chamber_flushed id=%s seq=%d", chamber_id, batch[len(batch) - 1].seq)
		return true
	}

	entries, listing_err := os.read_all_directory_by_path(store.chambers_path, context.temp_allocator)
	if !chamber_entry_removed(entries, listing_err, chamber_id) {
		return false
	}

	fmt.eprintfln("event=chamber_flush_failed id=%s reason=chamber_directory_removed dropped=%d", chamber_id, len(batch))

	return true
}

// An operator may delete a chamber's directory ([PER-1]), but a failed lookup, a missing or
// unreadable chambers directory, or an unmounted volume must not read as removal.
@(private)
chamber_entry_removed :: proc(entries: []os.File_Info, listing_err: os.Error, chamber_id: string) -> bool {
	if listing_err != nil {
		return false
	}

	for entry in entries {
		if entry.name == chamber_id {
			return false
		}
	}

	return true
}

@(private)
discard_chamber_ops :: proc(pending: ^[dynamic]Pending_Op, chamber_id: string) {
	allocator := runtime.heap_allocator()
	kept := 0

	for entry in pending {
		if entry.chamber_id == chamber_id {
			delete(entry.chamber_id, allocator)
			delete(entry.applied.client_id, allocator)
			delete(entry.applied.op.op_id, allocator)
			delete(entry.applied.op.patch.name, allocator)
			continue
		}

		pending[kept] = entry
		kept += 1
	}

	resize(pending, kept)
}
