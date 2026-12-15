package store

import "base:runtime"
import "core:encoding/json"
import "core:os"
import "core:path/filepath"
import "core:slice"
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

// A chamber's full state as storage writes it ([PER-2g]), its objects rendered as their rows.
Pending_State :: struct {
	chamber_id: string,
	meta:       core.Chamber_Meta,
	seq:        i64,
	objects:    []Object_Row,
	recent_ops: []core.Applied_Op_Id,
}

// What the writer has taken from its queue and neither written nor dropped.
Pending :: struct {
	ops:    [dynamic]Pending_Op,
	states: [dynamic]Pending_State,
}

WRITER_STOP_RETRIES :: 2
WRITER_STOP_RETRY_DELAY :: 100 * time.Millisecond

// `held` keeps a chamber's ops queued until its full state is in the same batch.
Chamber_Commit_Outcome :: enum {
	settled,
	held,
	retry,
	lost,
}

// `state` is the chamber's full state when the core handed one over, and nil otherwise.
Chamber_Commit :: #type proc(user_data: rawptr, chamber_id: string, batch: []Pending_Op, state: ^Pending_State) -> Chamber_Commit_Outcome

// A chamber behind storage, whose ops a permanent failure dropped ([PER-2c]), and what it waits for:
// the core to hand its full state over, the writer to write the state handed over, or, after a
// refused state, a reason to want one again.
Full_State_Need :: enum {
	wanted,
	handed_over,
	refused,
}

// `wanted_again` remembers a reason to want the full state that came while one was handed over,
// so a refusal of that one leaves the chamber wanted rather than refused.
Behind_Chamber :: struct {
	chamber_id:   string,
	need:         Full_State_Need,
	wanted_again: bool,
}

// `holding_last_take` keeps the stopping writer before its last take until the full states the
// stop wants are handed over; `at_last_take` says it waits there, which `parked` announces.
Writer :: struct {
	mutex:               sync.Mutex,
	wake:                sync.Cond,
	parked:              sync.Cond,
	queue:               [dynamic]Pending_Op,
	states:              [dynamic]Pending_State,
	held:                [dynamic]string,
	behind:              [dynamic]Behind_Chamber,
	flush_requested:     bool,
	stopping:            bool,
	holding_last_take:   bool,
	at_last_take:        bool,
	interval:            time.Duration,
	op_log_retain_bytes: int,
	thread:              ^thread.Thread,
	ops_lost_at_stop:    int,
}

writer_start :: proc(store: ^Store, flush_interval_seconds: f64, op_log_retain_bytes: int) {
	store.writer.interval = time.Duration(flush_interval_seconds * f64(time.Second))
	store.writer.op_log_retain_bytes = op_log_retain_bytes
	store.writer.queue = make([dynamic]Pending_Op, runtime.heap_allocator())
	store.writer.states = make([dynamic]Pending_State, runtime.heap_allocator())
	store.writer.held = make([dynamic]string, runtime.heap_allocator())
	store.writer.behind = make([dynamic]Behind_Chamber, runtime.heap_allocator())
	store.writer.thread = thread.create_and_start_with_poly_data(store, writer_loop, init_context = context)
}

// Lets the writer finish the pass it is in and holds it before its last take, then wants the full
// state of every chamber still behind storage, so the core can hand them over for that take
// ([PER-2h]). A state refused in the pass that was under way is wanted again too. `writer_stop`
// releases the writer.
writer_hold_last_take :: proc(store: ^Store) {
	writer := &store.writer

	sync.lock(&writer.mutex)
	defer sync.unlock(&writer.mutex)

	writer.stopping = true
	writer.holding_last_take = true
	sync.cond_signal(&writer.wake)

	for !writer.at_last_take {
		sync.cond_wait(&writer.parked, &writer.mutex)
	}

	want_full_states_again(writer)
}

writer_stop :: proc(store: ^Store) -> (ops_lost_at_stop: int) {
	sync.lock(&store.writer.mutex)
	store.writer.stopping = true
	store.writer.holding_last_take = false
	sync.cond_signal(&store.writer.wake)
	sync.unlock(&store.writer.mutex)

	thread.join(store.writer.thread)
	thread.destroy(store.writer.thread)
	writer_release(&store.writer)

	return store.writer.ops_lost_at_stop
}

// Each list keeps the allocator it grew with, but what it holds is always on the heap.
@(private)
writer_release :: proc(writer: ^Writer) {
	allocator := runtime.heap_allocator()

	for id in writer.held {
		delete(id, allocator)
	}
	delete(writer.held)

	for entry in writer.behind {
		delete(entry.chamber_id, allocator)
	}
	delete(writer.behind)

	for pending in writer.queue {
		free_pending_op(pending, allocator)
	}
	delete(writer.queue)

	for state in writer.states {
		free_pending_state(state, allocator)
	}
	delete(writer.states)

	writer.held, writer.behind, writer.queue, writer.states = nil, nil, nil, nil
}

@(private)
append_op :: proc(user_data: rawptr, chamber_id: string, applied: core.Op_Applied, applied_at: time.Time, change: core.Projection_Change) {
	store := (^Store)(user_data)
	pending := pending_op_record(chamber_id, applied, change, applied_at, runtime.heap_allocator())

	sync.lock(&store.writer.mutex)
	defer sync.unlock(&store.writer.mutex)

	append(&store.writer.queue, pending)

	if entry := behind_chamber(&store.writer, chamber_id); entry != nil {
		want_full_state_again(entry)
	}
}

@(private)
wanted_full_states :: proc(user_data: rawptr, allocator: runtime.Allocator) -> []string {
	store := (^Store)(user_data)

	sync.lock(&store.writer.mutex)
	defer sync.unlock(&store.writer.mutex)

	wanted := make([dynamic]string, allocator)
	for entry in store.writer.behind {
		if entry.need == .wanted {
			append(&wanted, strings.clone(entry.chamber_id, allocator))
		}
	}

	return wanted[:]
}

// Storage keeps at most one full state per chamber, so a state it no longer wants is dropped.
@(private)
hand_full_state :: proc(user_data: rawptr, state: core.Full_State) {
	store := (^Store)(user_data)

	if !is_full_state_wanted(store, state.chamber_id) {
		return
	}

	pending := pending_state_record(state, runtime.heap_allocator())

	if !queue_full_state(store, pending) {
		free_pending_state(pending, runtime.heap_allocator())
	}
}

@(private = "file")
is_full_state_wanted :: proc(store: ^Store, chamber_id: string) -> bool {
	sync.lock(&store.writer.mutex)
	defer sync.unlock(&store.writer.mutex)

	entry := behind_chamber(&store.writer, chamber_id)

	return entry != nil && entry.need == .wanted
}

@(private = "file")
queue_full_state :: proc(store: ^Store, pending: Pending_State) -> (queued: bool) {
	sync.lock(&store.writer.mutex)
	defer sync.unlock(&store.writer.mutex)

	entry := behind_chamber(&store.writer, pending.chamber_id)
	if entry == nil || entry.need != .wanted {
		return false
	}

	entry.need = .handed_over
	entry.wanted_again = false
	append(&store.writer.states, pending)

	return true
}

// The record is rendered on the caller's stack, as the core frees the state once it is handed over.
@(private)
pending_state_record :: proc(state: core.Full_State, allocator: runtime.Allocator) -> Pending_State {
	pending := Pending_State {
		chamber_id = strings.clone(state.chamber_id, allocator),
		meta       = core.clone_meta(state.meta, allocator),
		seq        = state.seq,
		objects    = make([]Object_Row, len(state.objects), allocator),
		recent_ops = make([]core.Applied_Op_Id, len(state.recent_ops), allocator),
	}

	for object, index in state.objects {
		pending.objects[index] = object_row(object, allocator)
	}

	for id, index in state.recent_ops {
		pending.recent_ops[index] = core.Applied_Op_Id{strings.clone(id.client_id, allocator), strings.clone(id.op_id, allocator), id.seq, id.applied_at}
	}

	return pending
}

@(private)
free_pending_state :: proc(pending: Pending_State, allocator: runtime.Allocator) {
	delete(pending.chamber_id, allocator)
	core.free_meta(pending.meta, allocator)

	for row in pending.objects {
		free_object_row(row, allocator)
	}
	delete(pending.objects, allocator)

	for id in pending.recent_ops {
		delete(id.client_id, allocator)
		delete(id.op_id, allocator)
	}
	delete(pending.recent_ops, allocator)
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
		payload    = marshal_stored(op_stored(applied.op, applied.effects), allocator),
		applied_at = applied_at,
		change     = Pending_Change{},
	}

	if meta, changed := change.meta.?; changed {
		pending.change.meta = core.clone_meta(meta, allocator)
	}

	pending.change.upserted = make([]Object_Row, len(change.upserted), allocator)
	for object, index in change.upserted {
		pending.change.upserted[index] = object_row(object, allocator)
	}

	pending.change.removed = make([]string, len(change.removed), allocator)
	for id, index in change.removed {
		pending.change.removed[index] = strings.clone(id, allocator)
	}

	return pending
}

@(private = "file")
object_row :: proc(object: core.Object, allocator: runtime.Allocator) -> Object_Row {
	return Object_Row {
		id     = strings.clone(object.id, allocator),
		kind   = object.kind,
		parent = strings.clone(object.parent, allocator),
		x      = object.x,
		y      = object.y,
		w      = object.w,
		h      = object.h,
		rot    = object.rot,
		z      = object.z,
		props  = marshal_stored(props_stored(object.props, context.temp_allocator), allocator),
	}
}

@(private = "file")
free_object_row :: proc(row: Object_Row, allocator: runtime.Allocator) {
	delete(row.id, allocator)
	delete(row.parent, allocator)
	delete(row.props, allocator)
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
		free_object_row(row, allocator)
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
Op_Stored :: struct {
	op_id:   string `json:",omitempty"`,
	type:    core.Op_Type,
	seq:     Maybe(i64) `json:",omitempty"`,
	object:  Maybe(Object_Stored) `json:",omitempty"`,
	id:      string `json:",omitempty"`,
	kind:    Maybe(core.Object_Kind) `json:",omitempty"`,
	patch:   Maybe(Object_Patch_Stored) `json:",omitempty"`,
	meta:    Maybe(Meta_Patch_Stored) `json:",omitempty"`,
	effects: []Effect_Stored `json:",omitempty"`,
	deleted: []string `json:",omitempty"`,
	ops:     []Op_Stored `json:",omitempty"`,
}

// A line conversion's ends, or a frame release's patch (ADR 0069). Rows written before carry a
// conversion as a patch of the line's whole props.
@(private = "file")
Effect_Stored :: union {
	Line_Conversion_Stored,
	Patch_Effect_Stored,
}

@(private = "file")
Line_Conversion_Stored :: struct {
	id:     string,
	points: []Line_End_Stored,
}

@(private = "file")
Patch_Effect_Stored :: struct {
	id:    string,
	patch: Object_Patch_Stored,
}

// A listed scale is the scale set, or `null` when the patch cleared it.
@(private = "file")
Meta_Patch_Stored :: struct {
	name:         Maybe(string) `json:",omitempty"`,
	skull:        Maybe(bool) `json:",omitempty"`,
	square_scale: Maybe(Maybe(Scale_Stored)) `json:",omitempty"`,
	hex_scale:    Maybe(Maybe(Scale_Stored)) `json:",omitempty"`,
}

@(private = "file")
Object_Patch_Stored :: struct {
	parent: Maybe(string) `json:",omitempty"`,
	x:      Maybe(f64) `json:",omitempty"`,
	y:      Maybe(f64) `json:",omitempty"`,
	w:      Maybe(f64) `json:",omitempty"`,
	h:      Maybe(f64) `json:",omitempty"`,
	rot:    Maybe(f64) `json:",omitempty"`,
	z:      Maybe(int) `json:",omitempty"`,
	props:  Props_Stored `json:",omitempty"`,
}

@(private = "file")
op_stored :: proc(op: core.Op, effects: []core.Effect) -> Op_Stored {
	stored := Op_Stored{op_id = op.op_id, type = op.type, id = op.id}

	if object, carried := op.object.?; carried {
		stored.object = object_stored(object, context.temp_allocator)
	}

	if meta, listed := op.meta.?; listed {
		stored.meta = Meta_Patch_Stored{name = meta.name, skull = meta.skull, square_scale = listed_scale_stored(meta.square_scale), hex_scale = listed_scale_stored(meta.hex_scale)}
	}

	if patch, listed := op.patch.?; listed {
		stored.kind = op.kind
		stored.patch = patch_stored(patch)
	}

	stored.effects = make([]Effect_Stored, len(effects), context.temp_allocator)
	for effect, index in effects {
		switch change in effect.change {
		case core.Line_Conversion:
			stored.effects[index] = Line_Conversion_Stored{effect.id, line_ends_stored(change.points, context.temp_allocator)}

		case core.Object_Patch:
			stored.effects[index] = Patch_Effect_Stored{effect.id, patch_stored(change)}
		}
	}

	stored.deleted = op.deleted

	if op.type == .revert {
		stored.seq = op.reverted_seq
	}

	if op.type == .batch || op.type == .revert {
		stored.ops = make([]Op_Stored, len(op.ops), context.temp_allocator)
		for batched, index in op.ops {
			stored.ops[index] = op_stored(batched, batched.effects)
		}
	}

	return stored
}

@(private = "file")
listed_scale_stored :: proc(scale: Maybe(Maybe(core.Scale))) -> Maybe(Maybe(Scale_Stored)) {
	if listed, is_listed := scale.?; is_listed {
		return Maybe(Scale_Stored)(scale_stored(listed))
	}

	return nil
}

@(private = "file")
patch_stored :: proc(patch: core.Object_Patch) -> Object_Patch_Stored {
	return Object_Patch_Stored{patch.parent, patch.x, patch.y, patch.w, patch.h, patch.rot, patch.z, props_stored(patch.props, context.temp_allocator)}
}

// The stored types are all marshallable, so only running out of memory can fail here.
@(private)
marshal_stored :: proc(value: any, allocator: runtime.Allocator) -> string {
	encoded, err := json.marshal(value, {use_enum_names = true}, allocator)
	assert(err == nil, "a stored value failed to marshal")

	return string(encoded)
}

// A chamber's ops are unwritten from when they are appended until the writer writes their batch.
// A chamber that lost ops stays behind storage, and unwritten, until its full state is written.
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

	return behind_chamber(&store.writer, chamber_id) != nil
}

// The caller holds the writer's mutex.
@(private = "file")
behind_chamber :: proc(writer: ^Writer, chamber_id: string) -> ^Behind_Chamber {
	for &entry in writer.behind {
		if entry.chamber_id == chamber_id {
			return &entry
		}
	}

	return nil
}

@(private = "file")
is_chamber_behind :: proc(store: ^Store, chamber_id: string) -> bool {
	sync.lock(&store.writer.mutex)
	defer sync.unlock(&store.writer.mutex)

	return behind_chamber(&store.writer, chamber_id) != nil
}

// A permanent failure dropped the chamber's ops, so storage wants its full state ([PER-2c]).
@(private = "file")
mark_chamber_behind :: proc(store: ^Store, chamber_id: string) {
	sync.lock(&store.writer.mutex)
	defer sync.unlock(&store.writer.mutex)

	if behind_chamber(&store.writer, chamber_id) == nil {
		append(&store.writer.behind, Behind_Chamber{chamber_id = strings.clone(chamber_id, runtime.heap_allocator()), need = .wanted})
	}
}

// The chamber still needs its full state ([PER-2i]). It is wanted again at once if a reason came
// while the refused one was handed over, and otherwise when `want_full_state_again` says so.
@(private = "file")
refuse_full_state :: proc(store: ^Store, chamber_id: string) {
	sync.lock(&store.writer.mutex)
	defer sync.unlock(&store.writer.mutex)

	if entry := behind_chamber(&store.writer, chamber_id); entry != nil {
		entry.need = .wanted if entry.wanted_again else .refused
		entry.wanted_again = false
	}
}

// Its full state was written, or its directory removed, so storage no longer waits for it.
@(private = "file")
clear_chamber_behind :: proc(store: ^Store, chamber_id: string) {
	sync.lock(&store.writer.mutex)
	defer sync.unlock(&store.writer.mutex)

	for entry, index in store.writer.behind {
		if entry.chamber_id == chamber_id {
			delete(entry.chamber_id, runtime.heap_allocator())
			ordered_remove(&store.writer.behind, index)
			return
		}
	}
}

// A full state is wanted again only when an op is appended for its chamber, a flush is requested
// or the server stops, so a database that keeps failing does not cost a copy of the chamber on
// every pass. A reason that comes while a state is handed over counts once that state is refused.
// The caller holds the writer's mutex.
@(private = "file")
want_full_state_again :: proc(entry: ^Behind_Chamber) {
	switch entry.need {
	case .refused:
		entry.need = .wanted

	case .handed_over:
		entry.wanted_again = true

	case .wanted:
	}
}

// The caller holds the writer's mutex.
@(private)
want_full_states_again :: proc(writer: ^Writer) {
	for &entry in writer.behind {
		want_full_state_again(&entry)
	}
}

// A flush request serves the whole server, so it wants every refused full state again.
@(private)
request_flush :: proc(user_data: rawptr) {
	store := (^Store)(user_data)

	sync.lock(&store.writer.mutex)
	defer sync.unlock(&store.writer.mutex)

	store.writer.flush_requested = true
	want_full_states_again(&store.writer)
	sync.cond_signal(&store.writer.wake)
}

@(private = "file")
writer_loop :: proc(store: ^Store) {
	pending := Pending{make([dynamic]Pending_Op, runtime.heap_allocator()), make([dynamic]Pending_State, runtime.heap_allocator())}
	defer release_thread_temp_allocator()

	for {
		stopping := writer_take(store, &pending)
		written_in_pass, lost_in_pass := counted_pass(&pending, commit_chamber_ops, store)
		count_settled_ops(written_in_pass, lost_in_pass)
		writer_release_settled(store, pending.ops[:])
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
// Ops that a permanent failure dropped were counted lost then, and a full state does not count them again.
@(private)
counted_pass :: proc(pending: ^Pending, commit: Chamber_Commit, user_data: rawptr) -> (written_ops, lost_ops: int) {
	queued := len(pending.ops)
	lost_ops = writer_pass(pending, commit, user_data)

	return queued - len(pending.ops) - lost_ops, lost_ops
}

// Ops still unwritten after the last retries are lost with the process ([PER-7b]); a full state
// still unwritten is not an op, so it is not counted ([PER-7c]).
@(private)
counted_stop :: proc(pending: ^Pending, commit: Chamber_Commit, user_data: rawptr, retries: int, delay: time.Duration) -> (written_ops, lost_ops: int) {
	queued := len(pending.ops)
	lost_ops = writer_retry_failed(pending, commit, user_data, retries, delay)
	written_ops = queued - len(pending.ops) - lost_ops
	lost_ops += report_lost_ops(pending.ops[:])

	return written_ops, lost_ops
}

@(private = "file")
writer_take :: proc(store: ^Store, pending: ^Pending) -> (stopping: bool) {
	writer := &store.writer

	sync.lock(&writer.mutex)
	defer sync.unlock(&writer.mutex)

	if !writer.flush_requested && !writer.stopping {
		sync.cond_wait_with_timeout(&writer.wake, &writer.mutex, writer.interval)
	}

	for writer.holding_last_take {
		writer.at_last_take = true
		sync.cond_signal(&writer.parked)
		sync.cond_wait(&writer.wake, &writer.mutex)
	}

	writer.flush_requested = false

	append(&pending.ops, ..writer.queue[:])
	clear(&writer.queue)
	append(&pending.states, ..writer.states[:])
	clear(&writer.states)
	hold_chamber_ids(writer, pending.ops[:])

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
// A full state is written with the chamber's ops by their seqs, not by where each was queued.
// A batch that retrying cannot fix is dropped as lost rather than retried forever.
@(private)
writer_pass :: proc(pending: ^Pending, commit: Chamber_Commit, user_data: rawptr) -> (lost_ops: int) {
	for chamber_id in pending_chamber_ids(pending.ops[:], pending.states[:]) {
		batch := chamber_ops_by_seq(pending.ops[:], chamber_id)

		switch commit(user_data, chamber_id, batch, pending_state_of(pending, chamber_id)) {
		case .settled:
			discard_chamber(pending, chamber_id)

		case .lost:
			lost_ops += report_chamber_ops_lost(pending.ops[:], chamber_id)
			discard_chamber(pending, chamber_id)

		case .held, .retry:
		}
	}

	return lost_ops
}

@(private = "file")
chamber_ops_by_seq :: proc(pending: []Pending_Op, chamber_id: string) -> []Pending_Op {
	batch := make([dynamic]Pending_Op, context.temp_allocator)

	for entry in pending {
		if entry.chamber_id == chamber_id {
			append(&batch, entry)
		}
	}

	slice.sort_by(batch[:], proc(first, second: Pending_Op) -> bool {
		return first.seq < second.seq
	})

	return batch[:]
}

@(private = "file")
pending_state_of :: proc(pending: ^Pending, chamber_id: string) -> ^Pending_State {
	for &state in pending.states {
		if state.chamber_id == chamber_id {
			return &state
		}
	}

	return nil
}

@(private)
writer_retry_failed :: proc(pending: ^Pending, commit: Chamber_Commit, user_data: rawptr, retries: int, delay: time.Duration) -> (lost_ops: int) {
	for _ in 0 ..< retries {
		if len(pending.ops) == 0 && len(pending.states) == 0 {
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

// A full state dropped without ops of its own loses nothing that was acknowledged, so it reports nothing here.
@(private = "file")
report_chamber_ops_lost :: proc(pending: []Pending_Op, chamber_id: string) -> (lost: int) {
	for entry in pending {
		if entry.chamber_id == chamber_id {
			lost += 1
		}
	}

	if lost > 0 {
		logfmt.error("chamber_ops_lost", {"id", chamber_id}, {"count", lost})
	}

	return
}

@(private = "file")
pending_chamber_ids :: proc(pending: []Pending_Op, states: []Pending_State = nil) -> []string {
	ids := make([dynamic]string, context.temp_allocator)

	for entry in pending {
		append_new_id(&ids, entry.chamber_id)
	}

	for state in states {
		append_new_id(&ids, state.chamber_id)
	}

	return ids[:]
}

@(private = "file")
append_new_id :: proc(ids: ^[dynamic]string, chamber_id: string) {
	for id in ids {
		if id == chamber_id {
			return
		}
	}

	append(ids, strings.clone(chamber_id, context.temp_allocator))
}

// While a chamber is behind storage, none of its ops are written until its full state is in the
// batch, so no crash finds a stored seq ahead of the stored projection ([PER-2c]).
@(private)
commit_chamber_ops :: proc(user_data: rawptr, chamber_id: string, batch: []Pending_Op, state: ^Pending_State = nil) -> Chamber_Commit_Outcome {
	store := (^Store)(user_data)

	if !safe_segment(chamber_id) {
		logfmt.warn("chamber_flush_failed", {"id", chamber_id}, {"count", len(batch)}, {"reason", "unsafe_chamber_id"})
		return .lost
	}

	if state == nil && is_chamber_behind(store, chamber_id) {
		return .held
	}

	db_path, db_path_err := filepath.join({store.chambers_path, chamber_id, CHAMBER_DB_FILE}, context.temp_allocator)
	if db_path_err != nil {
		return .retry
	}

	write, truncated, vacuum_failure := write_chamber_ops(db_path, chamber_id, batch, store.writer.op_log_retain_bytes, time.now(), state)
	if write == .written {
		log_chamber_written(chamber_id, written_seq(batch, state), state != nil, truncated, vacuum_failure)

		if state != nil {
			clear_chamber_behind(store, chamber_id)
		}

		return .settled
	}

	entries, listing_err := os.read_all_directory_by_path(store.chambers_path, context.temp_allocator)
	if chamber_entry_removed(entries, listing_err, chamber_id) {
		clear_chamber_behind(store, chamber_id)
		return .lost
	}

	if write == .permanent_failure && state != nil {
		refuse_full_state(store, chamber_id)
		return .lost
	}

	if write == .permanent_failure {
		mark_chamber_behind(store, chamber_id)
		return .lost
	}

	return .retry
}

@(private = "file")
log_chamber_written :: proc(chamber_id: string, seq: i64, full_state: bool, truncated: int, vacuum_failure: Maybe(string)) {
	if truncated > 0 {
		logfmt.debug("op_log_truncated", {"id", chamber_id}, {"count", truncated})
	}

	if full_state {
		logfmt.info("chamber_state_written", {"id", chamber_id}, {"seq", seq})
	} else {
		logfmt.debug("chamber_flushed", {"id", chamber_id}, {"seq", seq})
	}

	if reason, failed := vacuum_failure.?; failed {
		logfmt.warn("op_log_vacuum_failed", {"id", chamber_id}, {"reason", reason})
	}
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
discard_chamber :: proc(pending: ^Pending, chamber_id: string) {
	allocator := runtime.heap_allocator()
	kept := 0

	for entry in pending.ops {
		if entry.chamber_id == chamber_id {
			free_pending_op(entry, allocator)
			continue
		}

		pending.ops[kept] = entry
		kept += 1
	}

	resize(&pending.ops, kept)

	for state, index in pending.states {
		if state.chamber_id == chamber_id {
			free_pending_state(state, allocator)
			ordered_remove(&pending.states, index)
			return
		}
	}
}
