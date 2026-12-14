package core

import "base:runtime"
import "core:strings"
import "core:time"

// [OPS-8] fixes how far back a retry is recognized, and [OPS-8c] how long an op may stay pending;
// both are protocol constants, not configuration.
RECENT_OPS_PER_CLIENT :: 16
RECENT_OP_LIFETIME :: 2 * time.Minute
MAX_OP_AGE :: 60 * time.Second
MAX_OP_ID_BYTES :: 64

// An applied op's identity ([OPS-8]): who sent it, the id they gave it, the seq it took, and when
// the server applied it.
Applied_Op_Id :: struct {
	client_id:  string,
	op_id:      string,
	seq:        i64,
	applied_at: time.Time,
}

@(private)
Recent_Op :: struct {
	op_id:      string,
	seq:        i64,
	applied_at: time.Time,
}

// A client's latest applied ops, oldest first.
@(private)
Client_Recent_Ops :: struct {
	ops:   [RECENT_OPS_PER_CLIENT]Recent_Op,
	count: int,
}

// Each client's last RECENT_OPS_PER_CLIENT applied ops that are younger than RECENT_OP_LIFETIME,
// so memory follows recent activity rather than the op log's length.
Recent_Ops :: struct {
	clients: map[string]Client_Recent_Ops,
	bytes:   int,
}

valid_op_id :: proc(op_id: string) -> bool {
	return 0 < len(op_id) && len(op_id) <= MAX_OP_ID_BYTES && !has_control_character(op_id, false)
}

@(private)
recent_ops_init :: proc(recent: ^Recent_Ops, allocator: runtime.Allocator) {
	recent.clients = make(map[string]Client_Recent_Ops, allocator)
}

@(private)
recent_ops_destroy :: proc(recent: ^Recent_Ops, allocator: runtime.Allocator) {
	for client_id, &client in recent.clients {
		for op in client.ops[:client.count] {
			delete(op.op_id, allocator)
		}

		delete(client_id, allocator)
	}

	delete(recent.clients)
	recent.bytes = 0
}

@(private)
recent_seq :: proc(recent: ^Recent_Ops, client_id: string, op_id: string, now: time.Time) -> (seq: i64, found: bool) {
	client, known := &recent.clients[client_id]
	if !known {
		return 0, false
	}

	for op in client.ops[:client.count] {
		if op.op_id == op_id && !expired(op, now) {
			return op.seq, true
		}
	}

	return 0, false
}

// A key that appears twice keeps its first seq; the oldest op makes room once the client has
// RECENT_OPS_PER_CLIENT of them.
@(private)
remember_applied :: proc(recent: ^Recent_Ops, id: Applied_Op_Id, now: time.Time, allocator: runtime.Allocator) {
	if expired(Recent_Op{applied_at = id.applied_at}, now) {
		return
	}

	if _, known := recent_seq(recent, id.client_id, id.op_id, now); known {
		return
	}

	client, listed := &recent.clients[id.client_id]
	if !listed {
		key := strings.clone(id.client_id, allocator)
		recent.clients[key] = {}
		recent.bytes += remembered_client_bytes(key)
		client = &recent.clients[key]
	}

	if client.count == RECENT_OPS_PER_CLIENT {
		forget_oldest(recent, client, allocator)
	}

	client.ops[client.count] = Recent_Op{strings.clone(id.op_id, allocator), id.seq, id.applied_at}
	client.count += 1
	recent.bytes += remembered_op_bytes(id.op_id)
}

@(private)
recent_op_ids :: proc(recent: ^Recent_Ops, allocator: runtime.Allocator) -> []Applied_Op_Id {
	ids := make([dynamic]Applied_Op_Id, allocator)

	for client_id, &client in recent.clients {
		for op in client.ops[:client.count] {
			append(&ids, Applied_Op_Id{strings.clone(client_id, allocator), strings.clone(op.op_id, allocator), op.seq, op.applied_at})
		}
	}

	return ids[:]
}

// Drops expired ops, and clients left with none, so an idle chamber holds no op identities.
@(private)
forget_expired :: proc(recent: ^Recent_Ops, now: time.Time, allocator: runtime.Allocator) {
	emptied := make([dynamic]string, context.temp_allocator)

	for client_id, &client in recent.clients {
		for client.count > 0 && expired(client.ops[0], now) {
			forget_oldest(recent, &client, allocator)
		}

		if client.count == 0 {
			append(&emptied, client_id)
		}
	}

	for client_id in emptied {
		delete_key(&recent.clients, client_id)
		recent.bytes -= remembered_client_bytes(client_id)
		delete(client_id, allocator)
	}
}

@(private = "file")
forget_oldest :: proc(recent: ^Recent_Ops, client: ^Client_Recent_Ops, allocator: runtime.Allocator) {
	oldest := client.ops[0]
	recent.bytes -= remembered_op_bytes(oldest.op_id)
	delete(oldest.op_id, allocator)

	copy(client.ops[:], client.ops[1:client.count])
	client.count -= 1
	client.ops[client.count] = {}
}

@(private = "file")
expired :: proc(op: Recent_Op, now: time.Time) -> bool {
	return time.diff(op.applied_at, now) > RECENT_OP_LIFETIME
}
