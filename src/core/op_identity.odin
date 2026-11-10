package core

import "base:runtime"
import "core:container/queue"
import "core:strings"

// An applied op's identity ([OPS-8]): who sent it, the id they gave it, and the seq it took.
Applied_Op_Id :: struct {
	client_id: string,
	op_id:     string,
	seq:       i64,
}

@(private)
Remembered_Op :: struct {
	key: string,
	seq: i64,
}

// The latest `op_log_retain` applied ops by `(client_id, op_id)`, oldest first in `order`; an op
// that falls out of the window is forgotten, as truncation forgets it from the op log ([PER-4]).
Applied_Ops :: struct {
	seqs:  map[string]i64,
	order: queue.Queue(Remembered_Op),
	bytes: int,
}

@(private)
applied_ops_init :: proc(applied: ^Applied_Ops, allocator: runtime.Allocator) {
	applied.seqs = make(map[string]i64, allocator)
	queue.init(&applied.order, allocator = allocator)
}

@(private)
applied_ops_destroy :: proc(applied: ^Applied_Ops, allocator: runtime.Allocator) {
	for queue.len(applied.order) > 0 {
		delete(queue.pop_front(&applied.order).key, allocator)
	}

	queue.destroy(&applied.order)
	delete(applied.seqs)
}

@(private)
applied_seq :: proc(applied: ^Applied_Ops, client_id: string, op_id: string) -> (seq: i64, found: bool) {
	return applied.seqs[op_key(client_id, op_id, context.temp_allocator)]
}

@(private)
remember_applied :: proc(applied: ^Applied_Ops, id: Applied_Op_Id, retain: int, allocator: runtime.Allocator) {
	if _, known := applied_seq(applied, id.client_id, id.op_id); known || retain <= 0 {
		return
	}

	key := op_key(id.client_id, id.op_id, allocator)
	applied.seqs[key] = id.seq
	queue.push_back(&applied.order, Remembered_Op{key, id.seq})
	applied.bytes += remembered_bytes(key)

	for queue.len(applied.order) > retain {
		oldest := queue.pop_front(&applied.order)
		delete_key(&applied.seqs, oldest.key)
		applied.bytes -= remembered_bytes(oldest.key)
		delete(oldest.key, allocator)
	}
}

@(private = "file")
remembered_bytes :: proc(key: string) -> int {
	return REMEMBERED_OP_BASE_BYTES + len(key)
}

// A client id never contains NUL, so the first NUL ends it and the key is unambiguous.
@(private = "file")
op_key :: proc(client_id: string, op_id: string, allocator: runtime.Allocator) -> string {
	return strings.concatenate({client_id, "\x00", op_id}, allocator)
}
