# 0008. Patch odin-http's request body framing, carried as patch files over the pinned commit

- **Status:** Superseded by 0020
- **Date:** 2026-11-09

## Context

The pinned `odin-http` (0001) can be killed by one unauthenticated request. `response_send` drains unread bodies through the same `body()` call handlers use, so every route is exposed, including unknown paths and GETs. On a default `make build`:

- A negative `Content-Length`, or one that wraps negative, passes the limit check at `body.odin:134` and fails the assertion at `scanner.odin:21`.
- A chunked body with a trailer reaches `header_parse` at `body.odin:278` and fails the readonly assertion at `http.odin:190`.
- 20,000 one-byte chunks overflow the stack through scanner recursion at `body.odin:228`.

`OPTIONS * HTTP/1.1` is answered inside the library without calling any handler, and drains the body through the same paths. Neither `src/web` nor `Server_Opts` can reach it, so no check in our code can close it.

The first version of this record refused chunked requests and malformed lengths in a `src/web` middleware and left the library unpatched, because `deps/` is git-ignored and fetched by commit, so a local edit would not survive a fresh clone. That left the `OPTIONS *` crash open on direct connections, making a reverse proxy mandatory for untrusted networks against the plan.

## Decision

Fix the cause in odin-http. The fixes live in the repository as `patches/odin-http/NNNN-<topic>.patch`. `tools/fetch_deps.py` resets the checkout to the pinned commit and applies them in name order with `git apply`. A patch that does not apply cleanly stops `make deps`, so a pin move cannot drop a fix silently. `deps/odin-http` remains generated: local edits there are discarded on the next fetch.

The patches make the body reader safe for any input:

- A `Content-Length` that is not ASCII digits, or that overflows, is a read error, not an assertion.
- Trailer fields are read and discarded, never written into the readonly request headers. The product uses no trailers.
- Reading a chunked body uses constant stack depth, whatever the number of chunks.

A read error reaches the handler, or the drain in `response_send`, as an ordinary body error, which ends in a 400 or a closed connection. Chunked bodies keep the library's existing bound: their total counts against the same `max_length` as a `Content-Length` body.

With the library safe, `src/web` drops the framing middleware and its `MAX_REQUEST_CONTENT_LENGTH`, and restores `auto_expect_continue`. Chunked request bodies and `Expect: 100-continue` are then accepted. Keeping the refusal would hide whether the patches work, and the product has no reason of its own to refuse valid HTTP framing.

Each patch is reported upstream with its reproduction. When the pin moves to a commit that contains a fix, its patch is deleted.

A regression test sends each crashing request, including the `OPTIONS *` forms, to a running server and checks that the server still answers afterwards.

## Alternatives

- **Refuse bad framing in `src/web` and leave the library unpatched.** The first version of this record. It cannot reach `OPTIONS *`, so a directly exposed server stays killable, and it refuses valid HTTP that the library could serve.
- **Vendor odin-http in the repository.** Edits become ordinary commits, but the boundary between upstream and our fixes then exists only in history, and moving to a new upstream commit becomes a manual merge.
- **Fork and pin the fork's commit.** Clean history, but it means maintaining a public fork and rebasing it on every upstream move, for a handful of small fixes.
- **Rely on Caddy.** The plan makes the proxy optional, and Caddy 2.11.7 forwards chunked requests unchanged, so only `OPTIONS *` would be shielded.

## Consequences

A fresh clone builds the patched library through `make deps`. Each patch is a reviewable diff. Every pin move re-checks the patches: one that no longer applies needs rework, or deletion if upstream fixed the bug.

No known framing crash remains on direct connections, so the binary no longer depends on a proxy for these requests. The defect parked for `OPTIONS *` is resolved once the patches land.

Rejections the library makes before any handler, such as `Transfer-Encoding: gzip`, differing repeated lengths, a missing `Host`, or oversized headers, stay as empty-bodied 400, 431, 501, or 505 responses that close the connection, outside the [API-4] shape.

Patches tie us more closely to this library's internals, as the socket takeovers of 0002 and 0010 already do. The transport is an adapter ([ARCH-1]), so replacing odin-http, for example with an HTTP server in Odin's standard library, would replace `src/web`'s transport code and these patches together, without touching the core. Revisit when the pin moves, or when a replacement transport is considered.
