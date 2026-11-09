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

hub: Hub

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

persist :: proc(payload: string) -> (seq: i64, ok: bool) {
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
			"subscribers=%d queued=%d dropped_overflow=%d dropped_timeout=%d persist_max_us=%d persist_slow=%d",
			len(hub.subscribers),
			queued,
			hub.dropped_overflow,
			hub.dropped_timeout,
			hub.persist_max_us,
			hub.persist_slow,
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
	if len(os.args) != 4 || (os.args[3] != "inline" && os.args[3] != "background") {
		fmt.eprintln("usage: spike <port> <database> inline|background")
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
