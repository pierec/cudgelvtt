# 0044. Serve Prometheus metrics on a second listener

- **Status:** Accepted
- **Date:** 2026-11-16

## Context

The acceptance suite observes idle unloads, evictions, reloads and storage writes through the server's log lines ([MEM-3], [MEM-3b], [MEM-4], [MEM-4b], [PER-2b]). ADR 0043 took the log's event catalog out of the spec, so those steps depend on event names nothing promises, and it named a metrics or status endpoint as the trigger to revisit. An operator has the same need: how many chambers are loaded, how close the server is to `max_loaded_bytes`, and whether ops are being lost, without grepping a log.

## Decision

With `metrics.enable` true, the server opens a second listener on `metrics.host`:`metrics.port` (default `127.0.0.1`:`9464`) that answers `GET /metrics` in the Prometheus text exposition format 0.0.4 (`text/plain; version=0.0.4; charset=utf-8`, `# HELP` and `# TYPE` per metric, counters ending in `_total`). The format is written by hand: nine unlabelled samples need no library. The listener is off by default, binds loopback by default, and a listener that cannot bind stops startup. The public listener never serves metrics.

The metrics ([CONF-6]) are server-wide aggregates with no labels, so no chamber id, obol, client id, display name or client address can appear in them. Their names are spec contract, unlike log events, because dashboards and alerts depend on them.

Metrics are a cross-cutting concern, like the log: each package counts what it observes, and the core counts nothing. A leaf `metrics` package, importing none of ours, holds the sample type, collectors, and the exposition writer. Counters are package-level atomic globals in the package that sees the event: the store counts ops written and lost; the web adapter counts loads, unloads and evictions where it handles the core's residency reports, subscribers where it opens and closes event streams, and ops applied where `submit_op` gives an op a seq. The core keeps one query on its own state, `residency_stats`, which reads loaded chambers and loaded bytes under `chambers.mutex` alone, from each chamber's atomic `resident_bytes`, so a scrape never waits for a chamber lock. Each package exposes a collector, and `main` hands the list to the metrics listener, so the web adapter never imports the store. check-arch keeps the core and the `metrics` package free of each other's imports and of ours, respectively.

Odin has no metrics library or idiom to follow. Globals are what Prometheus clients use elsewhere; `context` is reserved for intercepting third-party code and takes no custom fields; thread-locals would split counts across the threads that increment them. Since Odin's test runner runs a package's tests on many threads in one process, unit tests never assert on a global counter: they test the pure logic that decides what to count, and the acceptance suite, one server process per scenario, proves the increments.

## Alternatives

- **A route on the public listener behind a token or an address check.** It exposes the surface to the internet by default and puts a secret in the operator's scrape config. Rejected for the separate, loopback-bound listener.
- **The OpenMetrics format, or a Prometheus client library.** OpenMetrics adds an `# EOF` terminator and stricter negotiation for no gain at this size; a library is a new dependency for a page of text. Rejected.
- **A JSON status endpoint.** Every monitoring stack would need an adapter. Rejected.
- **Per-chamber labels.** They would leak chamber ids and grow without bound with chambers. Rejected for aggregates.
- **Keep the log lines as probes.** They are not contract (ADR 0043). Rejected.
- **Counters owned by the core.** Every adapter's telemetry would pass through the domain, and the store's counts would ride the persistence port only to keep web from importing store. Rejected.
- **Counter handles injected into each component.** They keep unit tests isolated, at the cost of threading a pointer through every component and callback (the core's report callbacks carry no user data). Rejected for globals, with the testing rule above.

## Consequences

Scenarios observe residency and writes through a surface the spec owns; a renamed log line no longer breaks them. Renaming or removing a metric is now a spec change. The harness enables metrics in every scenario on a free port, so a regression in the listener shows up widely. Truncation ([PER-4b]) is still probed through the log. Revisit if per-chamber detail is ever needed, which would need a privacy answer for chamber ids first.
