package web

import "core:encoding/base64"
import "core:strings"
import "core:testing"
import "core:time"

import "../core"

SECRET := []byte{1, 2, 3, 4}

test_client :: proc(chamber_id := "ABCDEFGH", name := "Alice") -> core.Client {
	return core.Client{chamber_id = chamber_id, client_id = "CLIENT", name = name}
}

test_config :: proc(public_base_url := "") -> Web_Config {
	return Web_Config{public_base_url = public_base_url, session_secret = SECRET, session_ttl_seconds = 60}
}

@(test)
the_cookie_carries_its_chamber_scope_and_protections :: proc(t: ^testing.T) {
	cookie := session_cookie(test_config(), test_client(), time.unix(1000, 0), context.temp_allocator)

	testing.expect_value(t, cookie.name, "vtt_ABCDEFGH")
	testing.expect_value(t, cookie.path.?, "/c/ABCDEFGH")
	testing.expect_value(t, cookie.max_age_secs.?, 60)
	testing.expect(t, cookie.http_only)
	testing.expect(t, cookie.same_site == .Lax)
	testing.expect(t, !cookie.secure)
}

@(test)
an_https_base_url_makes_the_cookie_secure :: proc(t: ^testing.T) {
	cookie := session_cookie(test_config("https://vtt.example.org"), test_client(), time.unix(1000, 0), context.temp_allocator)

	testing.expect(t, cookie.secure)
}

@(test)
the_session_value_carries_client_name_and_expiry :: proc(t: ^testing.T) {
	cookie := session_cookie(test_config(), test_client(name = "Zoë?>"), time.unix(1000, 0), context.temp_allocator)
	parts := strings.split(cookie.value, ".", context.temp_allocator)

	testing.expect_value(t, len(parts), 4)
	testing.expect_value(t, parts[0], "CLIENT")
	testing.expect_value(t, parts[2], "1060")
	testing.expect_value(t, len(parts[3]), 64)

	name, err := base64.decode(parts[1], base64.DEC_URL_TABLE, allocator = context.temp_allocator)
	testing.expect(t, err == nil)
	testing.expect_value(t, string(name), "Zoë?>")
	testing.expect(t, strings.index_any(cookie.value, "+/=") < 0)
}

@(test)
the_signature_covers_every_field_and_the_chamber :: proc(t: ^testing.T) {
	base := signature_of(session_value(SECRET, test_client(), 1000, context.temp_allocator))

	testing.expect(t, base != signature_of(session_value(SECRET, test_client("ABCDEFGJ"), 1000, context.temp_allocator)))
	testing.expect(t, base != signature_of(session_value(SECRET, test_client(name = "Bob"), 1000, context.temp_allocator)))
	testing.expect(t, base != signature_of(session_value(SECRET, test_client(), 1001, context.temp_allocator)))
	testing.expect(t, base != signature_of(session_value([]byte{9}, test_client(), 1000, context.temp_allocator)))
}

@(private = "file")
signature_of :: proc(value: string) -> string {
	return value[strings.last_index_byte(value, '.') + 1:]
}
