package store

import "base:runtime"
import "core:encoding/json"
import "core:os"
import "core:path/filepath"
import "core:strings"
import "core:sync"
import "core:thread"
import "core:time"

import "../core"
import _ "../json_number"
import _ "../json_text"
import "../logfmt"

Pending_Op :: struct {
	chamber_id: string,
	seq:        i64,
	op_id:      string,
	client_id:  string,
	type:       core.Op_Type,
	payload:    string,
	applied_at: time.Time,
	change:     Pending_Change,
}

Pending_Change :: struct {
	meta:     Maybe(core.Chamber_Meta),
	upserted: []Object_Row,
	removed:  []string,
}

Object_Row :: struct {
	id:     string,
	kind:   core.Object_Kind,
	parent: string,
	x:      f64,
	y:      f64,
	w:      f64,
	h:      f64,
	rot:    f64,
	z:      int,
	props:  string,
}

WRITER_STOP_RETRIES :: 2
WRITER_STOP_RETRY_DELAY :: 100 * time.Millisecond

Chamber_Commit_Outcome :: enum {
	settled,
	retry,
	lost,
}

Chamber_Commit :: #type proc(user_data: rawptr, chamber_id: string, batch: []Pending_Op) -> Chamber_Commit_Outcome

Writer :: struct {
	mutex:               sync.Mutex,
	wake:                sync.Cond,
	queue:               [dynamic]Pending_Op,
	held:                [dynamic]string,
	behind:              [dynamic]string,
	flush_requested:     bool,
	stopping:            bool,
	interval:            time.Duration,
	op_log_retain_bytes: int,
	thread:              ^thread.Thread,
	ops_lost_at_stop:    int,
}

writer_start :: proc(store: ^Store, flush_interval_seconds: f64, op_log_retain_bytes: int) {
	store.writer.interval = time.Duration(flush_interval_seconds * f64(time.Second))
	store.writer.op_log_retain_bytes = op_log_retain_bytes
	store.writer.queue = make([dynamic]Pending_Op, runtime.heap_allocator())
	store.writer.held = make([dynamic]string, runtime.heap_allocator())
	store.writer.behind = make([dynamic]string, runtime.heap_allocator())
	store.writer.thread = thread.create_and_start_with_poly_data(store, writer_loop, init_context = context)
}

writer_stop :: proc(store: ^Store) -> (ops_lost_at_stop: int) {
	sync.lock(&store.writer.mutex)
	store.writer.stopping = true
	sync.cond_signal(&store.writer.wake)
	sync.unlock(&store.writer.mutex)

	thread.join(store.writer.thread)
	thread.destroy(store.writer.thread)
	writer_release(&store.writer)

	return store.writer.ops_lost_at_stop
}

// Each list keeps the allocator it grew with, but its chamber ids are always cloned on the heap.
@(private)
writer_release :: proc(writer: ^Writer) {
	allocator := runtime.heap_allocator()

	for id in writer.held {
		delete(id, allocator)
	}
	delete(writer.held)

	for id in writer.behind {
		delete(id, allocator)
	}
	delete(writer.behind)

	delete(writer.queue)
	writer.held, writer.behind, writer.queue = nil, nil, nil
}

@(private)
append_op :: proc(user_data: rawptr, chamber_id: string, applied: core.Op_Applied, change: core.Projection_Change) {
	store := (^Store)(user_data)
	pending := pending_op_record(chamber_id, applied, change, time.now(), runtime.heap_allocator())

	sync.lock(&store.writer.mutex)
	defer sync.unlock(&store.writer.mutex)

	append(&store.writer.queue, pending)
}

// The record is rendered on the caller's stack, as the applied op and change borrow chamber and request memory.
@(private)
pending_op_record :: proc(chamber_id: string, applied: core.Op_Applied, change: core.Projection_Change, applied_at: time.Time, allocator: runtime.Allocator) -> Pending_Op {
	pending := Pending_Op {
		chamber_id = strings.clone(chamber_id, allocator),
		seq        = applied.seq,
		op_id      = strings.clone(applied.op.op_id, allocator),
		client_id  = strings.clone(applied.client_id, allocator),
		type       = applied.op.type,
		payload    = marshal_stored(stored_op(applied.op, applied.effects), allocator),
		applied_at = applied_at,
		change     = Pending_Change{},
	}

	if meta, changed := change.meta.?; changed {
		pending.change.meta = core.clone_meta(meta, allocator)
	}

	pending.change.upserted = make([]Object_Row, len(change.upserted), allocator)
	for object, index in change.upserted {
		pending.change.upserted[index] = Object_Row {
			id     = strings.clone(object.id, allocator),
			kind   = object.kind,
			parent = strings.clone(object.parent, allocator),
			x      = object.x,
			y      = object.y,
			w      = object.w,
			h      = object.h,
			rot    = object.rot,
			z      = object.z,
			props  = marshal_stored(object.props, allocator),
		}
	}

	pending.change.removed = make([]string, len(change.removed), allocator)
	for id, index in change.removed {
		pending.change.removed[index] = strings.clone(id, allocator)
	}

	return pending
}

@(private)
free_pending_op :: proc(pending: Pending_Op, allocator: runtime.Allocator) {
	delete(pending.chamber_id, allocator)
	delete(pending.op_id, allocator)
	delete(pending.client_id, allocator)
	delete(pending.payload, allocator)

	if meta, changed := pending.change.meta.?; changed {
		core.free_meta(meta, allocator)
	}

	for row in pending.change.upserted {
		delete(row.id, allocator)
		delete(row.parent, allocator)
		delete(row.props, allocator)
	}
	delete(pending.change.upserted, allocator)

	for id in pending.change.removed {
		delete(id, allocator)
	}
	delete(pending.change.removed, allocator)
}

// The `ops.payload` format: the op's set fields, with only the listed fields of a patch. A batch
// holds its applied ops, each without an `op_id` and a delete with its own effects and deleted ids.
// A revert holds the seq it reverted and the ops it applied in the same form, with its own effects
// on the lines whose ends alone it put back.
@(private = "file")
Stored_Op :: struct {
	op_id:   string `json:",omitempty"`,
	type:    core.Op_Type,
	seq:     Maybe(i64) `json:",omitempty"`,
	object:  Maybe(core.Object) `json:",omitempty"`,
	id:      string `json:",omitempty"`,
	kind:    Maybe(core.Object_Kind) `json:",omitempty"`,
	patch:   Maybe(Stored_Patch) `json:",omitempty"`,
	meta:    Maybe(Stored_Meta_Patch) `json:",omitempty"`,
	effects: []Stored_Effect `json:",omitempty"`,
	deleted: []string `json:",omitempty"`,
	ops:     []Stored_Op `json:",omitempty"`,
}

// A line conversion's ends, or a frame release's patch (ADR 0069). Rows written before carry a
// conversion as a patch of the line's whole props.
@(private = "file")
Stored_Effect :: union {
	Stored_Line_Conversion,
	Stored_Patch_Effect,
}

@(private = "file")
Stored_Line_Conversion :: struct {
	id:     string,
	points: []core.Line_End,
}

@(private = "file")
Stored_Patch_Effect :: struct {
	id:    string,
	patch: Stored_Patch,
}

// A listed scale is the scale set, or `null` when the patch cleared it.
@(private = "file")
Stored_Meta_Patch :: struct {
	name:         Maybe(string) `json:",omitempty"`,
	skull:        Maybe(bool) `json:",omitempty"`,
	square_scale: Maybe(Maybe(core.Scale)) `json:",omitempty"`,
	hex_scale:    Maybe(Maybe(core.Scale)) `json:",omitempty"`,
}

@(private = "file")
Stored_Patch :: struct {
	parent: Maybe(string) `json:",omitempty"`,
	x:      Maybe(f64) `json:",omitempty"`,
	y:      Maybe(f64) `json:",omitempty"`,
	w:      Maybe(f64) `json:",omitempty"`,
	h:      Maybe(f64) `json:",omitempty"`,
	rot:    Maybe(f64) `json:",omitempty"`,
	z:      Maybe(int) `json:",omitempty"`,
	props:  core.Props `json:",omitempty"`,
}

@(private = "file")
stored_op :: proc(op: core.Op, effects: []core.Effect) -> Stored_Op {
	stored := Stored_Op{op_id = op.op_id, type = op.type, object = op.object, id = op.id}

	if meta, listed := op.meta.?; listed {
		stored.meta = Stored_Meta_Patch{name = meta.name, skull = meta.skull, square_scale = meta.square_scale, hex_scale = meta.hex_scale}
	}

	if patch, listed := op.patch.?; listed {
		stored.kind = op.kind
		stored.patch = stored_patch(patch)
	}

	stored.effects = make([]Stored_Effect, len(effects), context.temp_allocator)
	for effect, index in effects {
		switch change in effect.change {
		case core.Line_Conversion:
			stored.effects[index] = Stored_Line_Conversion{effect.id, change.points}

		case core.Object_Patch:
			stored.effects[index] = Stored_Patch_Effect{effect.id, stored_patch(change)}
		}
	}

	stored.deleted = op.deleted

	if op.type == .revert {
		stored.seq = op.reverted_seq
	}

	if op.type == .batch || op.type == .revert {
		stored.ops = make([]Stored_Op, len(op.ops), context.temp_allocator)
		for batched, index in op.ops {
			stored.ops[index] = stored_op(batched, batched.effects)
		}
	}

	return stored
}

@(private = "file")
stored_patch :: proc(patch: core.Object_Patch) -> Stored_Patch {
	return Stored_Patch{patch.parent, patch.x, patch.y, patch.w, patch.h, patch.rot, patch.z, patch.props}
}

// The stored types are all marshallable, so only running out of memory can fail here.
@(private)
marshal_stored :: proc(value: any, allocator: runtime.Allocator) -> string {
	encoded, err := json.marshal(value, {use_enum_names = true}, allocator)
	assert(err == nil, "a stored value failed to marshal")

	return string(encoded)
}

// A chamber's ops are unwritten from when they are appended until the writer writes their batch.
// A chamber that lost ops stays behind storage until ADR 0012's full-state write, which is not
// built yet, so it counts as unwritten for the rest of the process.
@(private)
has_unwritten_ops :: proc(user_data: rawptr, chamber_id: string) -> bool {
	store := (^Store)(user_data)

	sync.lock(&store.writer.mutex)
	defer sync.unlock(&store.writer.mutex)

	for entry in store.writer.queue {
		if entry.chamber_id == chamber_id {
			return true
		}
	}

	for id in store.writer.held {
		if id == chamber_id {
			return true
		}
	}

	for id in store.writer.behind {
		if id == chamber_id {
			return true
		}
	}

	return false
}

@(private = "file")
mark_chamber_behind :: proc(store: ^Store, chamber_id: string) {
	sync.lock(&store.writer.mutex)
	defer sync.unlock(&store.writer.mutex)

	for id in store.writer.behind {
		if id == chamber_id {
			return
		}
	}

	append(&store.writer.behind, strings.clone(chamber_id, runtime.heap_allocator()))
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
	defer release_thread_temp_allocator()

	for {
		stopping := writer_take(store, &pending)
		written_in_pass, lost_in_pass := counted_pass(&pending, commit_chamber_ops, store)
		count_settled_ops(written_in_pass, lost_in_pass)
		writer_release_settled(store, pending[:])
		free_all(context.temp_allocator)

		if stopping {
			written_at_stop, lost_at_stop := counted_stop(&pending, commit_chamber_ops, store, WRITER_STOP_RETRIES, WRITER_STOP_RETRY_DELAY)
			count_settled_ops(written_at_stop, lost_at_stop)
			store.writer.ops_lost_at_stop = lost_in_pass + lost_at_stop
			return
		}
	}
}

// Each pending op is one applied op, so an op that leaves `pending` without being lost was written.
@(private)
counted_pass :: proc(pending: ^[dynamic]Pending_Op, commit: Chamber_Commit, user_data: rawptr) -> (written_ops, lost_ops: int) {
	queued := len(pending)
	lost_ops = writer_pass(pending, commit, user_data)

	return queued - len(pending) - lost_ops, lost_ops
}

// Ops still unwritten after the last retries are lost with the process.
@(private)
counted_stop :: proc(pending: ^[dynamic]Pending_Op, commit: Chamber_Commit, user_data: rawptr, retries: int, delay: time.Duration) -> (written_ops, lost_ops: int) {
	queued := len(pending)
	lost_ops = writer_retry_failed(pending, commit, user_data, retries, delay)
	written_ops = queued - len(pending) - lost_ops
	lost_ops += report_lost_ops(pending[:])

	return written_ops, lost_ops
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
	hold_chamber_ids(writer, pending[:])

	return writer.stopping
}

@(private = "file")
writer_release_settled :: proc(store: ^Store, pending: []Pending_Op) {
	sync.lock(&store.writer.mutex)
	defer sync.unlock(&store.writer.mutex)

	hold_chamber_ids(&store.writer, pending)
}

// The caller holds the writer's mutex.
@(private = "file")
hold_chamber_ids :: proc(writer: ^Writer, pending: []Pending_Op) {
	allocator := runtime.heap_allocator()

	for id in writer.held {
		delete(id, allocator)
	}
	clear(&writer.held)

	for id in pending_chamber_ids(pending) {
		append(&writer.held, strings.clone(id, allocator))
	}
}

// One failing chamber must not delay another, so each pass offers every chamber one attempt.
// A chamber's ops stay queued in seq order until a whole batch commits, which keeps its seq contiguous on disk.
// A batch that retrying cannot fix is dropped as lost rather than retried forever.
@(private)
writer_pass :: proc(pending: ^[dynamic]Pending_Op, commit: Chamber_Commit, user_data: rawptr) -> (lost_ops: int) {
	for chamber_id in pending_chamber_ids(pending[:]) {
		batch := make([dynamic]Pending_Op, context.temp_allocator)

		for entry in pending {
			if entry.chamber_id == chamber_id {
				append(&batch, entry)
			}
		}

		switch commit(user_data, chamber_id, batch[:]) {
		case .settled:
			discard_chamber_ops(pending, chamber_id)

		case .lost:
			lost_ops += report_chamber_ops_lost(pending[:], chamber_id)
			discard_chamber_ops(pending, chamber_id)

		case .retry:
		}
	}

	return lost_ops
}

@(private)
writer_retry_failed :: proc(pending: ^[dynamic]Pending_Op, commit: Chamber_Commit, user_data: rawptr, retries: int, delay: time.Duration) -> (lost_ops: int) {
	for _ in 0 ..< retries {
		if len(pending) == 0 {
			return
		}

		time.sleep(delay)
		lost_ops += writer_pass(pending, commit, user_data)
		free_all(context.temp_allocator)
	}

	return
}

@(private = "file")
report_lost_ops :: proc(pending: []Pending_Op) -> (lost_ops: int) {
	for chamber_id in pending_chamber_ids(pending) {
		lost_ops += report_chamber_ops_lost(pending, chamber_id)
	}

	return
}

@(private = "file")
report_chamber_ops_lost :: proc(pending: []Pending_Op, chamber_id: string) -> (lost: int) {
	for entry in pending {
		if entry.chamber_id == chamber_id {
			lost += 1
		}
	}

	logfmt.error("chamber_ops_lost", {"id", chamber_id}, {"count", lost})

	return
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
commit_chamber_ops :: proc(user_data: rawptr, chamber_id: string, batch: []Pending_Op) -> Chamber_Commit_Outcome {
	store := (^Store)(user_data)

	if !safe_segment(chamber_id) {
		logfmt.warn("chamber_flush_failed", {"id", chamber_id}, {"count", len(batch)}, {"reason", "unsafe_chamber_id"})
		return .lost
	}

	db_path, db_path_err := filepath.join({store.chambers_path, chamber_id, CHAMBER_DB_FILE}, context.temp_allocator)
	if db_path_err != nil {
		return .retry
	}

	write, truncated, vacuum_failure := write_chamber_ops(db_path, chamber_id, batch, store.writer.op_log_retain_bytes, time.now())
	if write == .written {
		if truncated > 0 {
			logfmt.debug("op_log_truncated", {"id", chamber_id}, {"count", truncated})
		}

		logfmt.debug("chamber_flushed", {"id", chamber_id}, {"seq", batch[len(batch) - 1].seq})

		if reason, failed := vacuum_failure.?; failed {
			logfmt.warn("op_log_vacuum_failed", {"id", chamber_id}, {"reason", reason})
		}

		return .settled
	}

	entries, listing_err := os.read_all_directory_by_path(store.chambers_path, context.temp_allocator)
	if chamber_entry_removed(entries, listing_err, chamber_id) {
		return .lost
	}

	if write == .permanent_failure {
		mark_chamber_behind(store, chamber_id)
		return .lost
	}

	return .retry
}

// The writer runs with an init context, so its temp allocator outlives it unless it is freed.
@(private = "file")
release_thread_temp_allocator :: proc() {
	if context.temp_allocator.data == &runtime.global_default_temp_allocator_data {
		runtime.default_temp_allocator_destroy(&runtime.global_default_temp_allocator_data)
	}
}

// An operator may delete a chamber's directory ([PER-1]), which loses its unwritten ops ([PER-2f]),
// but a failed lookup, a missing or unreadable chambers directory, or an unmounted volume must not
// read as removal.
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
			free_pending_op(entry, allocator)
			continue
		}

		pending[kept] = entry
		kept += 1
	}

	resize(pending, kept)
}
