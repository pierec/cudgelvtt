# 0022. Accept chunked request bodies

- **Status:** Proposed
- **Date:** 2026-11-11

## Context

ADR 0020 gave the product its own HTTP/1.1 server and said "Bodies need `Content-Length`; a `Transfer-Encoding` header is answered 501 and the connection closes." That is legal for a server, but a client or reverse proxy that streams a request body without knowing its length can only use chunked framing. Before real use the product has to take such requests. The old odin-http patches (ADRs 0008, 0013) show the hazards: unbounded chunk metadata, trailers that are buffered, and recursion per chunk.

## Decision

`httpd` accepts `Transfer-Encoding: chunked` request bodies and nothing else.

- The header value must be `chunked`, ignoring case and surrounding whitespace. Any other coding, including lists such as `gzip, chunked`, is answered 501 and the connection closes.
- A header name must be a token (RFC 9110), so `Content-Length : 5` is refused instead of being stored under a name nobody looks up. A header value holding a control byte other than tab (a bare CR or LF would hide the header after it) is refused. Transfer codings, `Connection` and `Expect` are compared as ASCII, so no Unicode look-alike of `chunked` is accepted. The method must be a token and the target must hold no control character or space.
- A request with both `Transfer-Encoding` and `Content-Length`, a repeated `Transfer-Encoding`, or a chunked body on HTTP/1.0 is answered 400 and the connection closes, so two parties can never frame one stream differently.
- `read_body` decodes with a resumable state machine (`src/httpd/chunked.odin`) that is fed the bytes as they arrive and keeps no more than the decoded body. It never grows `connection.received` beyond one receive block.
- Limits are enforced while reading. A declared chunk size that would take the decoded body past the caller's limit ends the read at once with `.too_large`, so a size too big for an integer is also `.too_large`. A size line, extensions included, over 1024 bytes is malformed. Trailers are discarded and may total at most `MAX_HEAD_BYTES` (16 KiB). An empty or non-hex size, a bare line feed, or a chunk not followed by CRLF is malformed.
- `Body_Error.malformed` is new. Both callers answer 400 `invalid_payload`, and the connection closes because the stream position is unknown. `.incomplete` (the peer left) is answered the same way.
- `Expect: 100-continue` behaves as for `Content-Length` bodies. A chunked body the handler does not read closes the connection after the response, with the existing bounded drain. After a complete body, including its trailers, the connection stays usable and bytes of a pipelined request are kept.
- Responses are never chunked.

## Alternatives

- **Keep 501.** Simplest and already safe, but it excludes streaming clients and some proxies.
- **Accept any coding, or skip unknown ones.** A coding we do not decode would be read as body bytes, which is a smuggling vector for no benefit.
- **Buffer the whole raw body, then decode.** Easy to write, but memory then depends on what the peer sends rather than on the limit.

## Consequences

Callers see one more `Body_Error`. The decoder is a pure function of its input, tested without sockets. A decoded body grows by doubling in the request's temp allocator, so a large image upload can briefly use more than its size, where a `Content-Length` body is allocated once. Whitespace before the `;` of a chunk extension, which RFC 9112 asks recipients to tolerate, is refused as malformed. Revisit if a chunked image upload shows a memory problem, or if a client needs `Trailer` fields.
