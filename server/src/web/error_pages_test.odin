package web

import "core:strings"
import "core:testing"

import "../httpd"

@(private = "file")
answered :: proc(status: httpd.Status, accept: string, path := "/nowhere") -> httpd.Response {
	request := httpd.Request{path = path, headers = make(map[string]string, context.temp_allocator)}
	if accept != "" {
		request.headers["accept"] = accept
	}

	response := httpd.Response {
		status  = .OK,
		headers = make([dynamic]httpd.Header, context.temp_allocator),
		body    = strings.builder_make(context.temp_allocator),
	}

	#partial switch status {
	case .Not_Found:
		respond_error(&response, "not_found", .Not_Found)

	case .Internal_Server_Error:
		respond_failure(&response)

	case:
		respond_error(&response, "invalid_session", status)
	}

	offer_error_page(&request, &response)

	return response
}

@(private = "file")
headers_named :: proc(response: httpd.Response, name: string) -> []string {
	values := make([dynamic]string, context.temp_allocator)

	for header in response.headers {
		if header.name == name {
			append(&values, header.value)
		}
	}

	return values[:]
}

@(test)
html_listed_at_a_quality_other_than_zero_is_accepted :: proc(t: ^testing.T) {
	accepted := []string {
		"text/html",
		"TEXT/HTML;level=1;q=0.5",
		"application/json, text/html;q=0.1",
		"text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
		" text/html ; q=1 ",
		"text/html;Q=0.001",
		"text/html;q=0.01;foo=0",
		"text/html;q=",
		"text/html;q=0, text/html;q=0.5",
	}

	for accept in accepted {
		testing.expectf(t, accepts_html(accept), "%q is not taken to accept HTML", accept)
	}
}

@(test)
html_unlisted_or_at_quality_zero_is_not_accepted :: proc(t: ^testing.T) {
	refused := []string {
		"",
		"*/*",
		"application/json",
		"text/css,*/*;q=0.1",
		"text/*",
		"application/xhtml+xml",
		"text/htmlx",
		"text/event-stream",
		"text/html;q=0",
		"text/html;q=0.",
		"text/html;q=0.0",
		"text/html;q=0.000",
		"text/html; Q=0",
		"text/html;level=1;q=0",
		"application/json, text/html;q=0",
	}

	for accept in refused {
		testing.expectf(t, !accepts_html(accept), "%q is taken to accept HTML", accept)
	}
}

@(test)
a_404_not_accepting_html_keeps_its_json :: proc(t: ^testing.T) {
	response := answered(.Not_Found, "*/*")

	testing.expect_value(t, response.status, httpd.Status.Not_Found)
	testing.expect_value(t, strings.to_string(response.body), `{"error":"not_found"}`)
	testing.expect_value(t, len(headers_named(response, "content-type")), 1)
	testing.expect_value(t, headers_named(response, "content-type")[0], "application/json")
	testing.expect_value(t, len(headers_named(response, "vary")), 1)
	testing.expect_value(t, headers_named(response, "vary")[0], "Accept")
}

@(test)
a_404_accepting_html_is_the_dead_end_page :: proc(t: ^testing.T) {
	response := answered(.Not_Found, "text/html")
	page := strings.to_string(response.body)

	testing.expect_value(t, response.status, httpd.Status.Not_Found)
	testing.expect_value(t, len(headers_named(response, "content-type")), 1)
	testing.expect_value(t, headers_named(response, "content-type")[0], "text/html; charset=utf-8")
	testing.expect_value(t, headers_named(response, "content-security-policy")[0], PAGE_CONTENT_SECURITY_POLICY)
	testing.expect_value(t, headers_named(response, "vary")[0], "Accept")
	testing.expect(t, strings.contains(page, `<h1 class="error-heading">A dead end. This path leads nowhere.</h1>`))
	testing.expect(t, strings.contains(page, `<title>A dead end · Cudgel VTT</title>`))
	testing.expect(t, strings.contains(page, `<p class="error-status">404</p>`))
	testing.expect(t, !strings.contains(page, "error\":"))
}

@(test)
a_500_accepting_html_is_the_failure_page_on_a_closing_connection :: proc(t: ^testing.T) {
	response := answered(.Internal_Server_Error, "text/html")
	page := strings.to_string(response.body)

	testing.expect_value(t, response.status, httpd.Status.Internal_Server_Error)
	testing.expect(t, response.close)
	testing.expect_value(t, headers_named(response, "content-type")[0], "text/html; charset=utf-8")
	testing.expect_value(t, headers_named(response, "vary")[0], "Accept")
	testing.expect(t, strings.contains(page, `<h1 class="error-heading">The chamber will not open. Try again in a moment.</h1>`))
	testing.expect(t, strings.contains(page, `<title>The chamber will not open · Cudgel VTT</title>`))
	testing.expect(t, strings.contains(page, `<p class="error-status">500</p>`))
}

@(test)
a_500_not_accepting_html_stays_empty_on_a_closing_connection :: proc(t: ^testing.T) {
	response := answered(.Internal_Server_Error, "text/event-stream")

	testing.expect(t, response.close)
	testing.expect_value(t, strings.builder_len(response.body), 0)
	testing.expect_value(t, len(headers_named(response, "content-type")), 0)
	testing.expect_value(t, headers_named(response, "vary")[0], "Accept")
}

@(test)
other_errors_keep_their_json_whatever_they_accept :: proc(t: ^testing.T) {
	response := answered(.Unauthorized, "text/html")

	testing.expect_value(t, strings.to_string(response.body), `{"error":"invalid_session"}`)
	testing.expect_value(t, headers_named(response, "content-type")[0], "application/json")
	testing.expect_value(t, len(headers_named(response, "vary")), 0)
}

@(test)
a_streamed_response_is_left_alone :: proc(t: ^testing.T) {
	request := httpd.Request{headers = make(map[string]string, context.temp_allocator)}
	request.headers["accept"] = "text/html"
	response := httpd.Response{status = .Internal_Server_Error, headers = make([dynamic]httpd.Header, context.temp_allocator), sent = true}

	offer_error_page(&request, &response)

	testing.expect_value(t, len(response.headers), 0)
	testing.expect_value(t, strings.builder_len(response.body), 0)
}

@(test)
the_error_page_never_repeats_the_request_path :: proc(t: ^testing.T) {
	response := answered(.Not_Found, "text/html", "/c/ZZZZZZZZ/<b>lost-crypt")
	page := strings.to_string(response.body)

	testing.expect(t, !strings.contains(page, "ZZZZZZZZ"))
	testing.expect(t, !strings.contains(page, "lost-crypt"))
}

@(test)
the_error_pages_are_static_threshold_pages :: proc(t: ^testing.T) {
	for wording in ([]Error_Wording{NOT_FOUND_WORDING, FAILURE_WORDING}) {
		page := render_error_page(wording, context.temp_allocator)

		testing.expect(t, strings.contains(page, `<html lang="en" class="threshold">`))
		testing.expect(t, strings.contains(page, `<p class="wordmark"><a href="/">Cudgel <span class="vtt">VTT</span></a></p>`))
		testing.expect(t, strings.contains(page, `<a href="/">Return to the threshold</a>`))
		testing.expect_value(t, strings.count(page, "<h1"), 1)
		testing.expect(t, !strings.contains(page, "<script"))
		testing.expect(t, !strings.contains(page, `role="alert"`))
		testing.expect(t, !strings.contains(page, "river"))
		testing.expect(t, !strings.contains(page, "privacy"))
		testing.expect(t, !strings.contains(page, PLACEHOLDER_OPEN))
	}
}
