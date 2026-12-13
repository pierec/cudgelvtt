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
	testing.expect_value(t, cookie.path, "/c/ABCDEFGH")
	testing.expect_value(t, cookie.max_age_seconds, 60)
	testing.expect(t, !cookie.secure)

	header := set_cookie_value(cookie, context.temp_allocator)
	testing.expect(t, strings.contains(header, "; Path=/c/ABCDEFGH; Max-Age=60; HttpOnly; SameSite=Lax"))
	testing.expect(t, !strings.contains(header, "Secure"))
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

@(test)
a_session_issued_within_a_second_lasts_its_whole_lifetime :: proc(t: ^testing.T) {
	cookie := session_cookie(test_config(), test_client(), time.unix(1000, 1), context.temp_allocator)

	_, still_valid := verify_session(SECRET, "ABCDEFGH", cookie.value, time.unix(1060, 1), context.temp_allocator)
	_, outlived := verify_session(SECRET, "ABCDEFGH", cookie.value, time.unix(1061, 0), context.temp_allocator)

	testing.expect(t, still_valid)
	testing.expect(t, !outlived)
}

@(private = "file")
signature_of :: proc(value: string) -> string {
	return value[strings.last_index_byte(value, '.') + 1:]
}

@(private = "file")
NOW := time.unix(1000, 0)

@(private = "file")
issued_value :: proc(client := Issued_Client, expires_at: i64 = 1060) -> string {
	return session_value(SECRET, client, expires_at, context.temp_allocator)
}

@(private = "file")
Issued_Client := core.Client {
	chamber_id = "ABCDEFGH",
	client_id  = "CLIENT",
	name       = "Zoë?>",
}

@(test)
a_valid_session_yields_its_client :: proc(t: ^testing.T) {
	client, ok := verify_session(SECRET, "ABCDEFGH", issued_value(), NOW, context.temp_allocator)

	testing.expect(t, ok)
	testing.expect_value(t, client.chamber_id, "ABCDEFGH")
	testing.expect_value(t, client.client_id, "CLIENT")
	testing.expect_value(t, client.name, "Zoë?>")
}

@(test)
a_session_from_another_chamber_is_refused :: proc(t: ^testing.T) {
	_, ok := verify_session(SECRET, "ABCDEFGJ", issued_value(), NOW, context.temp_allocator)

	testing.expect(t, !ok)
}

@(test)
a_session_signed_with_another_secret_is_refused :: proc(t: ^testing.T) {
	_, ok := verify_session([]byte{9}, "ABCDEFGH", issued_value(), NOW, context.temp_allocator)

	testing.expect(t, !ok)
}

@(test)
an_expired_session_is_refused :: proc(t: ^testing.T) {
	_, ok := verify_session(SECRET, "ABCDEFGH", issued_value(expires_at = 1000), NOW, context.temp_allocator)

	testing.expect(t, !ok)
}

@(test)
a_session_expiring_after_now_is_accepted :: proc(t: ^testing.T) {
	_, ok := verify_session(SECRET, "ABCDEFGH", issued_value(expires_at = 1001), NOW, context.temp_allocator)

	testing.expect(t, ok)
}

@(test)
any_altered_part_of_a_session_is_refused :: proc(t: ^testing.T) {
	value := issued_value()

	for index in 0 ..< len(value) {
		altered := transmute([]byte)strings.clone(value, context.temp_allocator)
		altered[index] = altered[index] == 'A' ? 'B' : 'A'

		_, ok := verify_session(SECRET, "ABCDEFGH", string(altered), NOW, context.temp_allocator)
		testing.expectf(t, !ok, "altering byte %d was accepted", index)
	}
}

@(test)
a_malformed_session_is_refused :: proc(t: ^testing.T) {
	for value in ([]string{"", ".", "...", "a.b.c.d", "no-dots-here", "x.y.1"}) {
		_, ok := verify_session(SECRET, "ABCDEFGH", value, NOW, context.temp_allocator)
		testing.expectf(t, !ok, "accepted %q", value)
	}
}
