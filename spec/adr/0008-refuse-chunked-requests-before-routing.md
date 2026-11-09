# 0008. Refuse chunked requests and malformed lengths before routing, leaving odin-http unpatched

- **Status:** Proposed
- **Date:** 2026-11-09

## Context

The pinned `odin-http` (0001) can be killed by one unauthenticated request. `response_send` drains unread bodies through the same `body()` call handlers use, so every route is exposed, including unknown paths and GETs. On a default `make build`:

- A negative `Content-Length`, or one that wraps negative, passes the limit check at `body.odin:134` and fails the assertion at `scanner.odin:21`.
- A chunked body with a trailer reaches `header_parse` at `body.odin:278` and fails the readonly assertion at `http.odin:190`.
- 20,000 one-byte chunks overflow the stack through scanner recursion at `body.odin:228`.

The product needs neither chunked requests nor unusual lengths. Browser `fetch` with a string or Blob body sends `Content-Length`, and so does the planned raw image upload. The client does not use stream bodies.

## Decision

A middleware in `src/web` wraps the router and runs before routing on every request that reaches a handler. It refuses bad framing with 400 `{error: "invalid_payload"}` and `Connection: close`. Setting that header makes `response_must_close` true, so `response_send` skips the drain, and no code has read the body by then.

It refuses:

- any `Transfer-Encoding` request header
- any `Content-Length` that is not ASCII digits with a value of at most 1 GiB (`MAX_REQUEST_CONTENT_LENGTH`)

The bound sits well above the default 10 MiB `quotas.image_bytes`, so ordinary oversized bodies still get their 413 from the handler.

The server also sets `auto_expect_continue = false`. With it on, the library answers `Expect: 100-continue` without calling a handler, drains the body through the same crash path, and never dispatches the request.

`deps/odin-http` stays unpatched. It is git-ignored and fetched by commit, so a local edit would not survive a fresh clone, and carrying a fork is a larger commitment than this fix calls for. The check is also the right behavior on its own, because the product has no use for these requests.

## Alternatives

- **Patch or fork odin-http.** Fixes the cause, and is the only way to close the `OPTIONS *` gap below. It means owning a fork and re-applying it on every pin change. Reconsider it if direct exposure without a proxy must be supported, or report the bugs upstream and move the pin once they are fixed.
- **Support chunked by decoding it ourselves.** The library owns the socket and scanner, so this needs the fork anyway, for a feature no client uses.
- **Rely on Caddy alone.** The plan makes the proxy optional, and Caddy forwards chunked requests unchanged, so it does not remove those crash paths.

## Consequences

**Chunked clients are refused, including through Caddy.** Tested on Caddy 2.11.7: a client's chunked request reaches the upstream chunked with a plain `reverse_proxy`, and also with `request_buffers 64KiB`, whether the body is under or over the buffer size. Those clients get our 400 through the proxy. Requests with `Content-Length` pass unchanged. Any future client feature that sends a stream body must first buffer to a known length, and non-browser API clients must send `Content-Length`.

**A residual crash remains on direct connections.** `OPTIONS * HTTP/1.1` with bad framing is answered inside the library, without calling any handler, and still drains the body. It kills the server with a negative length, a trailer, or many chunks. Neither `src/web` nor `Server_Opts` can reach this path. Caddy 2.11.7 does not forward `OPTIONS *` to the upstream, so a server behind Caddy is shielded, provided its port is not otherwise reachable. Until this is fixed, do not expose the binary directly to untrusted networks.

**Header whitespace is not seen.** `header_parse` trims the value before the check runs, so `Content-Length:   5  ` arrives as `5` and is accepted. Optional whitespace around a field value is legal, and the library reads the same number. The pure check still refuses padded input, should the library ever stop trimming.

**Some refusals are not in the API-4 shape.** Rejections the library makes before any handler, such as `Transfer-Encoding: gzip`, differing repeated lengths, a missing `Host`, or oversized headers, stay as empty-bodied 400, 431, 501, or 505 responses that close the connection.

**`Expect` costs a wait for clients that use it.** With no interim 100, curl sends the body after its 1 second timeout and then succeeds. Browsers do not send `Expect`, and Caddy answers it itself.

**The 1 GiB bound caps configuration.** A `quotas.image_bytes` above 1 GiB would have larger uploads refused as 400. Raise the constant if that is ever needed.

Revisit this when the pin moves, or when the product needs direct exposure or streaming request bodies.
