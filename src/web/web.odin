// Package web adapts the core to the outside world: HTTP routes, SSE
// streams, JSON wire mapping, cookies, SSR templates.
// Depends on core; core must never depend on web.
package web

import "core:fmt"
import "core:net"
import "core:time"

import http "deps:odin-http"

import "../core"

LANDING_PAGE :: `<!doctype html><title>cudgelvtt</title>`
BIND_ATTEMPTS :: 20
BIND_RETRY_DELAY :: 100 * time.Millisecond

Web_State :: struct {
	chambers:        ^core.Chambers,
	public_base_url: string,
}

Chamber_Created_Body :: struct {
	id:   string,
	obol: string,
	url:  string,
}

Error_Body :: struct {
	error: string,
}

serve :: proc(chambers: ^core.Chambers, public_base_url: string, endpoint: net.Endpoint) -> net.Network_Error {
	state := Web_State{chambers, public_base_url}

	router: http.Router
	http.router_init(&router)
	http.route_get(&router, "/", http.handler(handle_landing_page))
	http.route_post(&router, "/chambers", http.Handler{user_data = &state, handle = handle_create_chamber})

	options := http.Default_Server_Opts
	options.thread_count = 1

	server: http.Server
	listen_with_retry(&server, endpoint, options) or_return
	http.server_shutdown_on_interrupt(&server)

	fmt.printfln("cudgelvtt: listening on %s", net.endpoint_to_string(endpoint, context.temp_allocator))

	return http.serve(&server, http.router_handler(&router))
}

@(private = "file")
listen_with_retry :: proc(server: ^http.Server, endpoint: net.Endpoint, options: http.Server_Opts) -> (err: net.Network_Error) {
	for _ in 0 ..< BIND_ATTEMPTS {
		server^ = {}
		err = http.listen(server, endpoint, options)

		if err != net.Bind_Error.Address_In_Use {
			return err
		}

		time.sleep(BIND_RETRY_DELAY)
	}

	return err
}

@(private = "file")
handle_landing_page :: proc(_: ^http.Request, response: ^http.Response) {
	http.respond_html(response, LANDING_PAGE)
}

@(private = "file")
handle_create_chamber :: proc(handler: ^http.Handler, _: ^http.Request, response: ^http.Response) {
	state := (^Web_State)(handler.user_data)

	created, rejection := core.create_chamber(state.chambers, context.temp_allocator)

	switch rejection {
	case .none:
		url := fmt.tprintf("%s/c/%s", state.public_base_url, created.id)
		http.respond_json(response, Chamber_Created_Body{created.id, created.obol, url}, .Created)

	case .chamber_limit:
		http.respond_json(response, Error_Body{"chamber_limit"}, .Too_Many_Requests)

	case .storage_failed:
		http.respond(response, http.Status.Internal_Server_Error)
	}
}
