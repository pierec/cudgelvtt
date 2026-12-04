package web

import "base:runtime"
import "core:strings"

import "../httpd"

ERROR_PAGE :: #load("pages/error.html", string)

STATUS_PLACEHOLDER :: "{{status}}"
HEADING_PLACEHOLDER :: "{{heading}}"

// What one error page says ([UI-94], [UI-94b]); its wording is in vtt-visual-design.md.
Error_Wording :: struct {
	status:  string,
	heading: string,
	title:   string,
}

NOT_FOUND_WORDING :: Error_Wording {
	status  = "404",
	heading = "A dead end. This path leads nowhere.",
	title   = "A dead end · Cudgel VTT",
}

FAILURE_WORDING :: Error_Wording {
	status  = "500",
	heading = "The chamber will not open. Try again in a moment.",
	title   = "The chamber will not open · Cudgel VTT",
}

// A 404 or a 500 answers a request that accepts HTML with its error page instead of its JSON or
// empty body ([API-12], [API-12b]), so either body may answer the same request and it varies by Accept.
offer_error_page :: proc(request: ^httpd.Request, response: ^httpd.Response) {
	if response.sent {
		return
	}

	wording: Error_Wording
	#partial switch response.status {
	case .Not_Found:
		wording = NOT_FOUND_WORDING

	case .Internal_Server_Error:
		wording = FAILURE_WORDING

	case:
		return
	}

	httpd.set_header(response, "vary", "Accept")

	if !accepts_html(request.headers["accept"]) {
		return
	}

	drop_header(response, "content-type")
	strings.builder_reset(&response.body)
	respond_html(response, render_error_page(wording, context.temp_allocator))
}

// An Accept header accepts HTML when it lists `text/html`, in any case and with any parameters, at a
// quality other than 0; `*/*` and `text/*` do not count ([API-12]).
accepts_html :: proc(accept: string) -> bool {
	rest := accept

	for element in strings.split_iterator(&rest, ",") {
		parameters := element
		media_type, _ := strings.split_iterator(&parameters, ";")

		if strings.equal_fold(strings.trim_space(media_type), "text/html") && !refused_by_quality(parameters) {
			return true
		}
	}

	return false
}

render_error_page :: proc(wording: Error_Wording, allocator: runtime.Allocator) -> string {
	substitutions := []Substitution {
		{placeholder = TITLE_PLACEHOLDER, value = wording.title},
		{placeholder = STATUS_PLACEHOLDER, value = wording.status},
		{placeholder = HEADING_PLACEHOLDER, value = wording.heading},
		{placeholder = VERSION_PLACEHOLDER, value = VERSION},
	}

	return expand_template(ERROR_PAGE, substitutions, allocator)
}

// The weight is the `q` parameter; a quality of 0 refuses the media type (RFC 9110 12.4.2).
@(private = "file")
refused_by_quality :: proc(parameters: string) -> bool {
	rest := parameters

	for parameter in strings.split_iterator(&rest, ";") {
		name, _, value := strings.partition(parameter, "=")

		if strings.equal_fold(strings.trim_space(name), "q") {
			return is_zero_quality(strings.trim_space(value))
		}
	}

	return false
}

// `0`, optionally followed by a point and any number of zeros.
@(private = "file")
is_zero_quality :: proc(value: string) -> bool {
	whole, _, fraction := strings.partition(value, ".")

	return whole == "0" && strings.trim_left(fraction, "0") == ""
}

@(private = "file")
drop_header :: proc(response: ^httpd.Response, name: string) {
	for index := len(response.headers) - 1; index >= 0; index -= 1 {
		if response.headers[index].name == name {
			ordered_remove(&response.headers, index)
		}
	}
}
