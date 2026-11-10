# 0013. More odin-http patches: Expect 100-continue, the chunk-data terminator, and bounded scanning

- **Status:** Superseded by 0020
- **Date:** 2026-11-10

## Context

0008 carries odin-http fixes as patch files and lists three: digit-only `Content-Length`, discarded trailers, and constant-stack chunked reads. It also restores `auto_expect_continue`, so that `Expect: 100-continue` is accepted. Implementing it and reviewing the result surfaced more defects at the pinned commit:

- With `auto_expect_continue` on, `on_headers_end` sends `100` as if it were the final response and returns, so the handler never runs. The body is then drained and the connection waits for the next request, so a client such as curl gets `100` and then hangs. Restoring the option without a fix breaks every `Expect` request instead of slowing it by curl's one-second wait.
- After a chunk's data, the reader asserts that the next line is empty (`body.odin:251`). A chunk with more data than its size line, such as `1\r\nxy\r\n`, fails that assertion and kills the process, on any route and on `OPTIONS *`, like the crashes 0008 fixes.
- The scanner grows its buffer by doubling and never reuses the bytes it has already consumed (`scanner.odin:160`). Trailer lines and chunk extensions count against no limit, so one request of endless trailers or long size lines grew a server from 4 MB to 267 MB, on any route and on `OPTIONS *`. With the stack overflow fixed, this is what remains of 0008's "safe for any input". It also contradicts 0008's statement that chunked bodies keep the library's existing bound.

0008 says each patch is reported upstream. The user decided on 2026-11-10 not to report anything upstream, so this record departs from 0008 on that point for its own patches and for 0008's.

## Decision

Carry these fixes in `patches/odin-http`, in the same way as the 0008 patches:

- `0003-chunked-constant-stack-depth.patch` also turns a non-empty line after chunk data into a `.Bad_Read_Count` read error, because it rewrites the same step.
- `0004-expect-continue-dispatches-request.patch` sends the literal `HTTP/1.1 100 Continue` interim response, then dispatches the request as usual: `OPTIONS *` is answered inside the library, and other requests reach the handler. Only HTTP/1.1 requests get the interim response, as RFC 9110 §10.1.1 requires, and the expectation is matched case-insensitively.
- A scanner patch reuses consumed buffer space before growing, so the buffer is bounded by the longest token rather than the whole request.
- The trailer section and each chunk-size line, extensions included, are capped by the server's header limit. Going over is a read error, never an assertion.

Nothing is reported upstream. A patch is deleted only when the pin moves to a commit that already contains its fix.

The regression tests in `tests/transport/test_request_framing.py` cover each case on a route and on `OPTIONS *`, plus an `Expect` request that must receive `100` and then the handler's `201`. The gate runs them for every milestone, so a regression blocks a commit.

## Alternatives

- **Keep `auto_expect_continue = false`.** No patch is needed, and `Expect` clients still work after their own timeout (one second for curl). This contradicts 0008, which restores the option, and leaves a library default that silently drops requests.
- **Cap the request size instead of fixing the scanner.** One limit at the connection would bound memory without touching the scanner, but a long-lived keep-alive connection would hit it through ordinary use, and the buffer would still grow to the cap on every connection.
- **Report the fixes upstream.** Declined by the user.

## Consequences

The pin carries more local patches, each to be reapplied and checked whenever the pin moves, with no upstream fix to wait for.

The interim `100` is sent before the handler runs, so a handler that refuses the request (401, 413) does so after the client has started sending its body. That is the usual cost of automatic `100-continue`. The server still drains or closes as for any other unread body.

A connection that stops sending is still held open, because the scanner has no read timeout. That is outside this record and is tracked for M2.
