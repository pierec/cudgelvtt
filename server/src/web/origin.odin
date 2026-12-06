package web

import "core:strings"

import "../httpd"
import "../logfmt"

// Refuses a write from another origin before anything else about it is judged ([API-14f]), so it
// applies nothing ([API-14g]). Answers the request itself when it refuses.
refuse_cross_origin_write :: proc(config: Web_Config, request: ^httpd.Request, response: ^httpd.Response) -> (refused: bool) {
	if request.method == "GET" || request.is_head {
		return false
	}

	fetch_site, has_fetch_site := request.headers["sec-fetch-site"]
	origin, has_origin := request.headers["origin"]

	claimed := Write_Origin {
		fetch_site = fetch_site if has_fetch_site else nil,
		origin     = origin if has_origin else nil,
		host       = request.headers["host"],
	}

	if write_origin_allowed(claimed, config.public_base_url) {
		return false
	}

	log_cross_origin_refused(claimed)
	respond_error(response, "cross_origin", .Forbidden)

	return true
}

@(private = "file")
log_cross_origin_refused :: proc(claimed: Write_Origin) {
	fields: [2]logfmt.Field
	count := 0

	if origin, present := claimed.origin.?; present {
		fields[count] = {"origin", origin}
		count += 1
	}

	if fetch_site, present := claimed.fetch_site.?; present {
		fields[count] = {"fetch_site", fetch_site}
		count += 1
	}

	logfmt.warn("cross_origin_refused", ..fields[:count])
}

// What a write says about where it comes from: its `Sec-Fetch-Site`, `Origin` and `Host` headers.
Write_Origin :: struct {
	fetch_site: Maybe(string),
	origin:     Maybe(string),
	host:       string,
}

// The browser's own word decides when it gives one ([API-14]); otherwise the origin must name the
// requested host ([API-14b]) or the public base URL ([API-14c]); a write naming neither passes ([API-14e]).
write_origin_allowed :: proc(claimed: Write_Origin, public_base_url: string) -> bool {
	if fetch_site, present := claimed.fetch_site.?; present {
		return fetch_site == "same-origin" || fetch_site == "none"
	}

	origin, present := claimed.origin.?
	if !present {
		return true
	}

	authority, has_scheme := after_scheme(origin)
	if has_scheme && authority != "" && equal_ascii_fold(authority, claimed.host) {
		return true
	}

	public_origin := url_origin(public_base_url)

	return public_origin != "" && equal_ascii_fold(origin, public_origin)
}

// `url` up to the first `/` after its `://`, or "" when it names no host.
url_origin :: proc(url: string) -> string {
	authority, has_scheme := after_scheme(url)
	if !has_scheme {
		return ""
	}

	host_end := strings.index_byte(authority, '/')
	if host_end < 0 {
		host_end = len(authority)
	}

	if host_end == 0 {
		return ""
	}

	return url[:len(url) - len(authority) + host_end]
}

@(private = "file")
after_scheme :: proc(url: string) -> (rest: string, found: bool) {
	separator := strings.index(url, "://")
	if separator < 0 {
		return "", false
	}

	return url[separator + len("://"):], true
}

// Folds ASCII letters only, so no multi-byte letter can pass for an ASCII one.
equal_ascii_fold :: proc(a: string, b: string) -> bool {
	if len(a) != len(b) {
		return false
	}

	for index in 0 ..< len(a) {
		if ascii_lower(a[index]) != ascii_lower(b[index]) {
			return false
		}
	}

	return true
}

@(private = "file")
ascii_lower :: proc(character: byte) -> byte {
	if character >= 'A' && character <= 'Z' {
		return character + ('a' - 'A')
	}

	return character
}
