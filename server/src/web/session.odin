package web

import "base:runtime"
import "core:crypto"
import "core:crypto/hash"
import "core:crypto/hmac"
import "core:crypto/sha2"
import "core:encoding/base64"
import "core:encoding/hex"
import "core:fmt"
import "core:strconv"
import "core:strings"
import "core:time"

import "../core"
import "../httpd"

SESSION_COOKIE_PREFIX :: "vtt_"
HTTPS_PREFIX :: "https://"
SESSION_SIGNED_FIELDS :: 3

Session_Cookie :: struct {
	name:            string,
	value:           string,
	path:            string,
	max_age_seconds: int,
	secure:          bool,
}

session_cookie :: proc(config: Web_Config, client: core.Client, now: time.Time, allocator: runtime.Allocator) -> Session_Cookie {
	expires_at := whole_second_not_before(now) + i64(config.session_ttl_seconds)

	return Session_Cookie {
		name = strings.concatenate({SESSION_COOKIE_PREFIX, client.chamber_id}, allocator),
		value = session_value(config.session_secret, client, expires_at, allocator),
		path = fmt.aprintf("/c/%s", client.chamber_id, allocator = allocator),
		max_age_seconds = config.session_ttl_seconds,
		secure = strings.has_prefix(config.public_base_url, HTTPS_PREFIX),
	}
}

// Expiry is signed in whole seconds, so a session never ends before the cookie's Max-Age.
@(private = "file")
whole_second_not_before :: proc(moment: time.Time) -> i64 {
	return time.to_unix_seconds(time.time_add(moment, time.Second - time.Nanosecond))
}

// Scripts never read the cookie, and it is not sent on cross-site subrequests.
set_cookie_value :: proc(cookie: Session_Cookie, allocator: runtime.Allocator) -> string {
	secure := "; Secure" if cookie.secure else ""

	return fmt.aprintf("%s=%s; Path=%s; Max-Age=%d; HttpOnly; SameSite=Lax%s", cookie.name, cookie.value, cookie.path, cookie.max_age_seconds, secure, allocator = allocator)
}

issue_session_cookie :: proc(config: Web_Config, response: ^httpd.Response, client: core.Client, now: time.Time) {
	cookie := session_cookie(config, client, now, context.temp_allocator)
	httpd.set_header(response, "set-cookie", set_cookie_value(cookie, context.temp_allocator))
}

session_value :: proc(secret: []byte, client: core.Client, expires_at: i64, allocator: runtime.Allocator) -> string {
	name := base64.encode(transmute([]byte)client.name, base64.ENC_URL_TABLE, context.temp_allocator, {.No_Padding})
	fields := fmt.tprintf("%s.%s.%d", client.client_id, name, expires_at)

	return fmt.aprintf("%s.%s", fields, session_tag(secret, client.chamber_id, fields), allocator = allocator)
}

member_session :: proc(config: Web_Config, request: ^httpd.Request, chamber_id: string, now: time.Time, allocator: runtime.Allocator) -> (client: core.Client, ok: bool) {
	cookie_name := strings.concatenate({SESSION_COOKIE_PREFIX, chamber_id}, context.temp_allocator)
	value := httpd.request_cookie(request, cookie_name) or_return

	return verify_session(config.session_secret, chamber_id, value, now, allocator)
}

verify_session :: proc(secret: []byte, chamber_id: string, value: string, now: time.Time, allocator: runtime.Allocator) -> (client: core.Client, ok: bool) {
	tag_separator := strings.last_index_byte(value, '.')
	if tag_separator < 0 {
		return {}, false
	}

	fields := value[:tag_separator]
	presented := value[tag_separator + 1:]
	expected := session_tag(secret, chamber_id, fields)

	if crypto.compare_constant_time(transmute([]byte)presented, transmute([]byte)expected) != 1 {
		return {}, false
	}

	parts := strings.split(fields, ".", context.temp_allocator)
	if len(parts) != SESSION_SIGNED_FIELDS {
		return {}, false
	}

	expires_at := strconv.parse_i64_of_base(parts[2], 10) or_return
	if time.to_unix_seconds(now) >= expires_at {
		return {}, false
	}

	name, decode_err := base64.decode(parts[1], base64.DEC_URL_TABLE, allocator = allocator, options = {.Strict, .No_Padding})
	if decode_err != nil {
		return {}, false
	}

	return core.Client{chamber_id, strings.clone(parts[0], allocator), string(name)}, true
}

@(private = "file")
session_tag :: proc(secret: []byte, chamber_id: string, fields: string) -> string {
	message := fmt.tprintf("%s.%s", chamber_id, fields)

	tag: [sha2.DIGEST_SIZE_256]byte
	hmac.sum(hash.Algorithm.SHA256, tag[:], transmute([]byte)message, secret)

	return string(hex.encode(tag[:], context.temp_allocator))
}
