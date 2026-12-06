package web

import "core:strings"
import "core:testing"

import "../httpd"

@(private = "file")
SERVED_HOST :: "vtt.example.org:8080"

@(test)
a_same_origin_or_user_initiated_fetch_site_passes_whatever_its_origin :: proc(t: ^testing.T) {
	for fetch_site in ([]string{"same-origin", "none"}) {
		testing.expect(t, write_origin_allowed({fetch_site = fetch_site, origin = "https://evil.example.com", host = SERVED_HOST}, ""))
		testing.expect(t, write_origin_allowed({fetch_site = fetch_site, origin = "null", host = SERVED_HOST}, ""))
	}
}

@(test)
any_other_fetch_site_is_refused_whatever_its_origin :: proc(t: ^testing.T) {
	for fetch_site in ([]string{"same-site", "cross-site", "Same-Origin", ""}) {
		testing.expect(t, !write_origin_allowed({fetch_site = fetch_site, origin = "http://vtt.example.org:8080", host = SERVED_HOST}, ""))
	}
}

@(test)
an_origin_naming_the_host_passes_in_any_case :: proc(t: ^testing.T) {
	testing.expect(t, write_origin_allowed({origin = "http://vtt.example.org:8080", host = SERVED_HOST}, ""))
	testing.expect(t, write_origin_allowed({origin = "https://VTT.Example.ORG:8080", host = SERVED_HOST}, ""))
}

@(test)
an_origin_naming_another_host_is_refused :: proc(t: ^testing.T) {
	for origin in ([]string{"https://evil.example.com", "http://vtt.example.org", "http://vtt.example.org:1", "vtt.example.org:8080", "http://", "null", ""}) {
		testing.expect(t, !write_origin_allowed({origin = origin, host = SERVED_HOST}, ""), origin)
	}
}

@(test)
a_write_without_a_host_is_refused_any_origin :: proc(t: ^testing.T) {
	testing.expect(t, !write_origin_allowed({origin = "http://"}, ""))
}

@(test)
a_write_naming_no_origin_passes :: proc(t: ^testing.T) {
	testing.expect(t, write_origin_allowed({host = SERVED_HOST}, ""))
	testing.expect(t, write_origin_allowed({}, "https://vtt.example.org"))
}

@(test)
an_origin_matching_the_public_base_url_passes_whatever_the_host :: proc(t: ^testing.T) {
	testing.expect(t, write_origin_allowed({origin = "https://VTT.example.org", host = "127.0.0.1:8080"}, "https://vtt.example.org/"))
	testing.expect(t, write_origin_allowed({origin = "https://vtt.example.org", host = "127.0.0.1:8080"}, "https://vtt.example.org/play/"))
	testing.expect(t, !write_origin_allowed({origin = "http://vtt.example.org", host = "127.0.0.1:8080"}, "https://vtt.example.org"))
	testing.expect(t, !write_origin_allowed({origin = "null", host = "127.0.0.1:8080"}, "null"))
}

@(test)
a_url_origin_ends_at_the_first_slash_after_its_scheme :: proc(t: ^testing.T) {
	testing.expect_value(t, url_origin("https://vtt.example.org"), "https://vtt.example.org")
	testing.expect_value(t, url_origin("https://vtt.example.org/"), "https://vtt.example.org")
	testing.expect_value(t, url_origin("https://vtt.example.org:8443/play/x"), "https://vtt.example.org:8443")
	testing.expect_value(t, url_origin(""), "")
	testing.expect_value(t, url_origin("vtt.example.org/play"), "")
	testing.expect_value(t, url_origin("https:///play"), "")
}

@(test)
ascii_folding_leaves_other_letters_alone :: proc(t: ^testing.T) {
	testing.expect(t, equal_ascii_fold("Application/JSON", "application/json"))
	testing.expect(t, !equal_ascii_fold("application/jſon", "application/json"))
	testing.expect(t, !equal_ascii_fold("application/jso", "application/json"))
}

@(private = "file")
refused :: proc(method: string, origin: string) -> (was_refused: bool, logged: Logged_Lines, response: httpd.Response) {
	request := httpd.Request{method = method, path = "/chambers", headers = make(map[string]string, context.temp_allocator)}
	request.is_head = method == "HEAD"
	request.headers["origin"] = origin
	request.headers["host"] = SERVED_HOST

	response = httpd.Response {
		status  = .OK,
		headers = make([dynamic]httpd.Header, context.temp_allocator),
		body    = strings.builder_make(context.temp_allocator),
	}

	logged = Logged_Lines{make([dynamic]string, context.temp_allocator)}
	runner_logger := context.logger
	context.logger = capturing_logger(&logged)

	was_refused = refuse_cross_origin_write({}, &request, &response)

	context.logger = runner_logger

	return
}

@(test)
a_refused_write_is_answered_and_logged_with_its_origin :: proc(t: ^testing.T) {
	was_refused, logged, response := refused("POST", "https://evil.example.com")

	testing.expect(t, was_refused)
	testing.expect_value(t, response.status, httpd.Status.Forbidden)
	testing.expect_value(t, strings.to_string(response.body), `{"error":"cross_origin"}`)
	testing.expect_value(t, len(logged.lines), 1)
	testing.expect_value(t, logged.lines[0], `warn event=cross_origin_refused origin=https://evil.example.com`)
}

@(test)
a_write_refused_by_its_fetch_site_is_logged_with_it :: proc(t: ^testing.T) {
	logged := Logged_Lines{make([dynamic]string, context.temp_allocator)}
	request := httpd.Request{method = "POST", headers = make(map[string]string, context.temp_allocator)}
	request.headers["sec-fetch-site"] = "same-site"
	response := httpd.Response{headers = make([dynamic]httpd.Header, context.temp_allocator), body = strings.builder_make(context.temp_allocator)}

	runner_logger := context.logger
	context.logger = capturing_logger(&logged)

	testing.expect(t, refuse_cross_origin_write({}, &request, &response))

	context.logger = runner_logger

	testing.expect_value(t, len(logged.lines), 1)
	testing.expect_value(t, logged.lines[0], `warn event=cross_origin_refused fetch_site=same-site`)
}

@(test)
a_read_is_never_refused :: proc(t: ^testing.T) {
	for method in ([]string{"GET", "HEAD"}) {
		was_refused, logged, response := refused(method, "https://evil.example.com")

		testing.expect(t, !was_refused)
		testing.expect_value(t, response.status, httpd.Status.OK)
		testing.expect_value(t, len(logged.lines), 0)
	}
}

@(test)
any_other_method_is_a_write :: proc(t: ^testing.T) {
	for method in ([]string{"POST", "PUT", "DELETE", "PATCH", "OPTIONS"}) {
		was_refused, _, _ := refused(method, "https://evil.example.com")

		testing.expect(t, was_refused, method)
	}
}
