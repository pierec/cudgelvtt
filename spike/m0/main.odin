// M0 de-risking spike: a #loaded page, SSE on odin-http, and static SQLite.
// Throwaway evidence for the ADRs in spec/adr/; product code lives in src/.
package spike

import "base:runtime"
import "core:bytes"
import "core:c"
import "core:fmt"
import "core:nbio"
import "core:net"
import "core:os"
import "core:strconv"
import "core:strings"
import "core:sync"
import "core:thread"
import "core:time"

import http "deps:odin-http"

foreign import sqlite "../../out/libsqlite3.a"

@(default_calling_convention = "c")
foreign sqlite {
	sqlite3_libversion :: proc() -> cstring ---
	sqlite3_open :: proc(path: cstring, db: ^rawptr) -> c.int ---
	sqlite3_exec :: proc(db: rawptr, sql: cstring, cb: rawptr, arg: rawptr, err: ^cstring) -> c.int ---
	sqlite3_prepare_v2 :: proc(db: rawptr, sql: cstring, n: c.int, stmt: ^rawptr, tail: ^cstring) -> c.int ---
	sqlite3_bind_int64 :: proc(stmt: rawptr, i: c.int, value: i64) -> c.int ---
	sqlite3_bind_text :: proc(stmt: rawptr, i: c.int, text: [^]byte, n: c.int, destructor: rawptr) -> c.int ---
	sqlite3_step :: proc(stmt: rawptr) -> c.int ---
	sqlite3_reset :: proc(stmt: rawptr) -> c.int ---
	sqlite3_last_insert_rowid :: proc(db: rawptr) -> i64 ---
	sqlite3_errmsg :: proc(db: rawptr) -> cstring ---
}

SQLITE_OK :: 0
SQLITE_DONE :: 101

PAGE :: #load("page.html", string)

MAX_QUEUED_BYTES :: 1 << 20
SEND_TIMEOUT :: 5 * time.Second
BUFFER_RELEASE_DELAY :: 2 * time.Second
CHECKPOINT_INTERVAL :: 1 * time.Second

Subscriber :: struct {
	response:  ^http.Response,
	socket:    net.TCP_Socket,
	queued:    [dynamic]byte,
	in_flight: [dynamic]byte,
	send_op:   ^nbio.Operation,
	recv_op:   ^nbio.Operation,
	recv_buf:  [64]byte,
}

Hub :: struct {
	subscribers:      [dynamic]^Subscriber,
	dropped_overflow: int,
	dropped_timeout:  int,
	persist_max_us:   int,
	persist_slow:     int,
	db:               rawptr,
	insert:           rawptr,
}

Pending_Op :: struct {
	seq:     i64,
	payload: string,
}

Writer :: struct {
	enabled:         bool,
	mutex:           sync.Mutex,
	wake:            sync.Cond,
	queue:           [dynamic]Pending_Op,
	flush_requested: bool,
	interval:        time.Duration,
	next_seq:        i64,
	flushed_seq:     i64,
}

hub: Hub
writer: Writer

subscriber_create :: proc(response: ^http.Response) -> ^Subscriber {
	allocator := runtime.heap_allocator()

	subscriber := new(Subscriber, allocator)
	subscriber.response = response
	subscriber.socket = response._conn.socket
	subscriber.queued = make([dynamic]byte, allocator)
	subscriber.in_flight = make([dynamic]byte, allocator)

	return subscriber
}

subscriber_release :: proc(_: ^nbio.Operation, subscriber: ^Subscriber) {
	delete(subscriber.queued)
	delete(subscriber.in_flight)
	free(subscriber, runtime.heap_allocator())
}

subscriber_drop :: proc(subscriber: ^Subscriber) {
	for candidate, index in hub.subscribers {
		if candidate == subscriber {
			unordered_remove(&hub.subscribers, index)
			break
		}
	}

	if writer.enabled && len(hub.subscribers) == 0 {
		writer_request_flush()
	}

	nbio.remove(subscriber.send_op)
	nbio.remove(subscriber.recv_op)
	subscriber.send_op = nil
	subscriber.recv_op = nil

	subscriber.response._conn.state = .Will_Close
	http.respond(subscriber.response)

	nbio.timeout_poly(BUFFER_RELEASE_DELAY, subscriber, subscriber_release)
}

subscriber_pump :: proc(subscriber: ^Subscriber) {
	if subscriber.send_op != nil || len(subscriber.queued) == 0 { return }

	subscriber.queued, subscriber.in_flight = subscriber.in_flight, subscriber.queued
	clear(&subscriber.queued)

	subscriber.send_op = nbio.send_poly(
		subscriber.socket,
		{subscriber.in_flight[:]},
		subscriber,
		on_subscriber_sent,
		timeout = SEND_TIMEOUT,
	)
}

on_subscriber_sent :: proc(op: ^nbio.Operation, subscriber: ^Subscriber) {
	subscriber.send_op = nil

	if op.send.err != nil {
		if op.send.err == nbio.Send_Error(nbio.TCP_Send_Error.Timeout) {
			hub.dropped_timeout += 1
		}
		subscriber_drop(subscriber)
		return
	}

	clear(&subscriber.in_flight)
	subscriber_pump(subscriber)
}

on_subscriber_recv :: proc(op: ^nbio.Operation, subscriber: ^Subscriber) {
	subscriber.recv_op = nil

	if op.recv.err != nil || op.recv.received == 0 {
		subscriber_drop(subscriber)
		return
	}

	subscriber_listen(subscriber)
}

subscriber_listen :: proc(subscriber: ^Subscriber) {
	subscriber.recv_op = nbio.recv_poly(subscriber.socket, {subscriber.recv_buf[:]}, subscriber, on_subscriber_recv)
}

subscriber_enqueue :: proc(subscriber: ^Subscriber, frame: []byte) {
	if len(subscriber.queued) + len(frame) > MAX_QUEUED_BYTES {
		hub.dropped_overflow += 1
		subscriber_drop(subscriber)
		return
	}

	append(&subscriber.queued, ..frame)
	subscriber_pump(subscriber)
}

broadcast :: proc(frame: []byte) {
	#reverse for subscriber in hub.subscribers {
		subscriber_enqueue(subscriber, frame)
	}
}

handle_page :: proc(_: ^http.Request, response: ^http.Response) {
	http.respond_html(response, PAGE)
}

handle_events :: proc(_: ^http.Request, response: ^http.Response) {
	response.status = .OK
	http.headers_set_content_type(&response.headers, "text/event-stream")
	http.headers_set_unsafe(&response.headers, "cache-control", "no-cache")
	http.headers_set_close(&response.headers)
	http._response_write_heading(response, -1)

	subscriber := subscriber_create(response)
	append(&subscriber.queued, ..bytes.buffer_to_bytes(&response._buf))
	bytes.buffer_reset(&response._buf)

	append(&hub.subscribers, subscriber)
	subscriber_enqueue(subscriber, transmute([]byte)string("event: snapshot\ndata: {}\n\n"))
	subscriber_listen(subscriber)
}

writer_append :: proc(payload: string) -> i64 {
	writer.next_seq += 1

	sync.lock(&writer.mutex)
	defer sync.unlock(&writer.mutex)

	append(&writer.queue, Pending_Op{writer.next_seq, strings.clone(payload, runtime.heap_allocator())})
	return writer.next_seq
}

writer_request_flush :: proc() {
	sync.lock(&writer.mutex)
	defer sync.unlock(&writer.mutex)

	writer.flush_requested = true
	sync.cond_signal(&writer.wake)
}

writer_take_batch :: proc(spare: ^[dynamic]Pending_Op) {
	sync.lock(&writer.mutex)
	defer sync.unlock(&writer.mutex)

	if !writer.flush_requested {
		sync.cond_wait_with_timeout(&writer.wake, &writer.mutex, writer.interval)
	}

	writer.flush_requested = false
	writer.queue, spare^ = spare^, writer.queue
}

writer_commit :: proc(db: rawptr, insert: rawptr, batch: []Pending_Op) {
	sqlite3_exec(db, "BEGIN IMMEDIATE", nil, nil, nil)

	for op in batch {
		sqlite3_bind_int64(insert, 1, op.seq)
		sqlite3_bind_text(insert, 2, raw_data(op.payload), c.int(len(op.payload)), nil)
		if sqlite3_step(insert) != SQLITE_DONE {
			fmt.panicf("write-behind insert: %s", sqlite3_errmsg(db))
		}
		sqlite3_reset(insert)
	}

	sqlite3_exec(db, "COMMIT", nil, nil, nil)
}

writer_worker :: proc(path: string) {
	db: rawptr
	if sqlite3_open(strings.clone_to_cstring(path), &db) != SQLITE_OK {
		fmt.panicf("writer open %s: %s", path, sqlite3_errmsg(db))
	}
	sqlite3_exec(db, "PRAGMA synchronous = NORMAL", nil, nil, nil)

	insert: rawptr
	sql: cstring = "INSERT INTO ops (seq, payload) VALUES (?, ?)"
	if sqlite3_prepare_v2(db, sql, -1, &insert, nil) != SQLITE_OK {
		fmt.panicf("writer prepare: %s", sqlite3_errmsg(db))
	}

	batch := make([dynamic]Pending_Op, runtime.heap_allocator())
	for {
		clear(&batch)
		writer_take_batch(&batch)
		if len(batch) == 0 { continue }

		writer_commit(db, insert, batch[:])
		sync.atomic_store(&writer.flushed_seq, batch[len(batch) - 1].seq)

		for op in batch {
			delete(op.payload, runtime.heap_allocator())
		}
	}
}

persist :: proc(payload: string) -> (seq: i64, ok: bool) {
	if writer.enabled {
		started := time.tick_now()
		defer hub.persist_max_us = max(hub.persist_max_us, int(time.duration_microseconds(time.tick_since(started))))
		return writer_append(payload), true
	}

	defer sqlite3_reset(hub.insert)

	started := time.tick_now()
	defer {
		elapsed := int(time.duration_microseconds(time.tick_since(started)))
		hub.persist_max_us = max(hub.persist_max_us, elapsed)
		if elapsed >= 50_000 { hub.persist_slow += 1 }
	}

	sqlite3_bind_text(hub.insert, 1, raw_data(payload), c.int(len(payload)), nil)
	if sqlite3_step(hub.insert) != SQLITE_DONE {
		fmt.eprintln("insert failed:", sqlite3_errmsg(hub.db))
		return 0, false
	}

	return sqlite3_last_insert_rowid(hub.db), true
}

handle_publish :: proc(request: ^http.Request, response: ^http.Response) {
	on_body :: proc(user: rawptr, body: http.Body, err: http.Body_Error) {
		response := (^http.Response)(user)

		seq, ok := persist(string(body))
		if err != nil || !ok {
			http.respond(response, http.Status.Internal_Server_Error)
			return
		}

		frame := fmt.tprintf("id: %d\nevent: op\ndata: %s\n\n", seq, string(body))
		broadcast(transmute([]byte)frame)

		http.respond_plain(response, fmt.tprintf("%d", seq))
	}

	http.body(request, 1 << 20, response, on_body)
}

handle_stats :: proc(_: ^http.Request, response: ^http.Response) {
	queued := 0
	for subscriber in hub.subscribers {
		queued += len(subscriber.queued) + len(subscriber.in_flight)
	}

	http.respond_plain(
		response,
		fmt.tprintf(
			"subscribers=%d queued=%d dropped_overflow=%d dropped_timeout=%d persist_max_us=%d persist_slow=%d flushed_seq=%d",
			len(hub.subscribers),
			queued,
			hub.dropped_overflow,
			hub.dropped_timeout,
			hub.persist_max_us,
			hub.persist_slow,
			sync.atomic_load(&writer.flushed_seq),
		),
	)
}

database_exec :: proc(sql: cstring) {
	if sqlite3_exec(hub.db, sql, nil, nil, nil) != SQLITE_OK {
		fmt.panicf("%s: %s", sql, sqlite3_errmsg(hub.db))
	}
}

database_open :: proc(path: string) {
	if sqlite3_open(strings.clone_to_cstring(path), &hub.db) != SQLITE_OK {
		fmt.panicf("open %s: %s", path, sqlite3_errmsg(hub.db))
	}

	database_exec("PRAGMA journal_mode = WAL")
	database_exec("PRAGMA synchronous = NORMAL")
	database_exec("PRAGMA cache_size = -256")
	database_exec("CREATE TABLE IF NOT EXISTS ops (seq INTEGER PRIMARY KEY AUTOINCREMENT, payload TEXT NOT NULL)")

	sql: cstring = "INSERT INTO ops (payload) VALUES (?)"
	if sqlite3_prepare_v2(hub.db, sql, -1, &hub.insert, nil) != SQLITE_OK {
		fmt.panicf("prepare: %s", sqlite3_errmsg(hub.db))
	}
}

checkpoint_worker :: proc(path: string) {
	db: rawptr
	if sqlite3_open(strings.clone_to_cstring(path), &db) != SQLITE_OK {
		fmt.panicf("checkpoint open %s: %s", path, sqlite3_errmsg(db))
	}

	for {
		time.sleep(CHECKPOINT_INTERVAL)
		sqlite3_exec(db, "PRAGMA wal_checkpoint(PASSIVE)", nil, nil, nil)
	}
}

main :: proc() {
	mode_ok := len(os.args) == 5 && (os.args[3] == "inline" || os.args[3] == "background" || os.args[3] == "writebehind")
	if !mode_ok {
		fmt.eprintln("usage: spike <port> <database> inline|background|writebehind <flush_ms>")
		os.exit(2)
	}

	flush_ms, flush_ok := strconv.parse_int(os.args[4])
	if !flush_ok {
		fmt.eprintln("invalid flush interval:", os.args[4])
		os.exit(2)
	}

	port, port_ok := strconv.parse_int(os.args[1])
	if !port_ok {
		fmt.eprintln("invalid port:", os.args[1])
		os.exit(2)
	}

	fmt.println("sqlite", sqlite3_libversion())
	database_open(os.args[2])

	if os.args[3] == "background" {
		database_exec("PRAGMA wal_autocheckpoint = 0")
		thread.create_and_start_with_poly_data(os.args[2], checkpoint_worker)
	}

	if os.args[3] == "writebehind" {
		writer.enabled = true
		writer.interval = time.Duration(flush_ms) * time.Millisecond
		writer.queue = make([dynamic]Pending_Op, runtime.heap_allocator())
		thread.create_and_start_with_poly_data(os.args[2], writer_worker)
	}

	router: http.Router
	http.router_init(&router)
	http.route_get(&router, "/", http.handler(handle_page))
	http.route_get(&router, "/events", http.handler(handle_events))
	http.route_get(&router, "/stats", http.handler(handle_stats))
	http.route_post(&router, "/publish", http.handler(handle_publish))

	options := http.Default_Server_Opts
	options.thread_count = 1

	server: http.Server
	http.server_shutdown_on_interrupt(&server)

	endpoint := net.Endpoint{address = net.IP4_Loopback, port = port}
	err := http.listen_and_serve(&server, http.router_handler(&router), endpoint, options)
	fmt.println("stopped:", err)
}
