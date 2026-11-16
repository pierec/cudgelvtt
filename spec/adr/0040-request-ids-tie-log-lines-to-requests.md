# 0040. Request ids tie log lines to requests

- **Status:** Accepted
- **Date:** 2026-11-16

## Context

From spec v0.41 the server logs member activity: joins, refused obols and presence ([CHAM-4i], [CHAM-4j], [CHAM-4k], [PRES-3b], [PRES-3c]). Several lines can come from one request, and many requests run at once, one connection per thread. Nothing ties a line to the request that caused it, or to the line a reverse proxy wrote for the same request. That link matters, because the proxy is the only place client addresses are logged (§GOAL non-goals). A member reporting a failure also has nothing to quote.

## Decision

- Every response carries `X-Request-Id: <id>`. That includes error responses, redirects and the head of an event stream ([API-9]). Adding a response header is the only wire change, and older clients ignore it.
- An incoming `X-Request-Id` is kept when the request carries exactly one such header, and its value is 1 to 64 characters from `A-Z a-z 0-9 . _ : -`. nginx's `$request_id` and the ids other proxies generate fit those bounds. Anything else is replaced, without an error: a missing, empty, longer or repeated header, or other characters ([API-9b]). The bounds keep untrusted text short and free of anything a log line or a header would need to escape.
- Otherwise the server generates the id: 16 characters of the [CHAM-2] alphabet from the cryptographic random source ([API-9c]). That is about 79 bits, so ids don't collide in practice. There is no counter shared between threads, and none resets on restart. An id is never derived from a session, `client_id` or address.
- Every line logged while a request is handled carries `request_id=<id>`, whatever code logs it, foreign `core:log` text included ([CONF-4e]). The id travels with the request-scoped logger, not as a parameter of each event. `member_present` and `member_absent` carry the id of the event stream request that opened or ended the connection, however it ends ([CONF-4f]). Lines written outside any request carry none ([CONF-4g]): storage writes, sweeps, startup.

## Alternatives

- **Generated ids only.** Every id would be unique and none would come from a client, but our log could not be joined with the proxy's, which holds the addresses.
- **Honor the header only when an operator enables it.** Ids could not be spoofed without a proxy, at the cost of one more config key. Without that key, the proxy link would be off by default. A spoofed id only confuses someone reading the log; it grants nothing.
- **Log the id without echoing it.** No wire change, but a member could not report an id, and scenarios could not tie a response to its log line.

## Consequences

- An operator can find every line of a failed request from the id a member reports, or from the proxy's log.
- An id supplied by a client is not guaranteed unique. It is a correlation aid, never an identity.
- The id has to reach whatever thread logs on a request's behalf. If `member_absent` can be logged off the stream's thread, the subscription must carry the id. A flush caused by a request's op runs on the writer thread and is not tied to the request. Revisit if operators need that link.
