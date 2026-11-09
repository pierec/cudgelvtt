package web

import "base:runtime"
import "core:crypto/hash"
import "core:crypto/hmac"
import "core:crypto/sha2"
import "core:encoding/base64"
import "core:encoding/hex"
import "core:fmt"
import "core:strings"
import "core:time"

import http "deps:odin-http"

import "../core"

SESSION_COOKIE_PREFIX :: "vtt_"
HTTPS_PREFIX :: "https://"

session_cookie :: proc(config: Web_Config, client: core.Client, now: time.Time, allocator: runtime.Allocator) -> http.Cookie {
	expires_at := time.to_unix_seconds(now) + i64(config.session_ttl_seconds)

	return http.Cookie {
		name = strings.concatenate({SESSION_COOKIE_PREFIX, client.chamber_id}, allocator),
		value = session_value(config.session_secret, client, expires_at, allocator),
		path = fmt.aprintf("/c/%s", client.chamber_id, allocator = allocator),
		max_age_secs = config.session_ttl_seconds,
		http_only = true,
		secure = strings.has_prefix(config.public_base_url, HTTPS_PREFIX),
		same_site = .Lax,
	}
}

session_value :: proc(secret: []byte, client: core.Client, expires_at: i64, allocator: runtime.Allocator) -> string {
	name := base64.encode(transmute([]byte)client.name, base64.ENC_URL_TABLE, context.temp_allocator, {.No_Padding})
	fields := fmt.tprintf("%s.%s.%d", client.client_id, name, expires_at)

	return fmt.aprintf("%s.%s", fields, session_tag(secret, client.chamber_id, fields), allocator = allocator)
}

@(private = "file")
session_tag :: proc(secret: []byte, chamber_id: string, fields: string) -> string {
	message := fmt.tprintf("%s.%s", chamber_id, fields)

	tag: [sha2.DIGEST_SIZE_256]byte
	hmac.sum(hash.Algorithm.SHA256, tag[:], transmute([]byte)message, secret)

	return string(hex.encode(tag[:], context.temp_allocator))
}
