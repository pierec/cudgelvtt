# 0043. Keep the log event catalog out of the spec

- **Status:** Proposed
- **Date:** 2026-11-16

## Context

Spec v0.41 put the server log's event catalog into the spec: which events are logged, and each one's name, level and fields ([CHAM-1d], [CHAM-4i], [CHAM-4j], [CHAM-4k], [CHAM-4m], [PRES-3b], [PRES-3c], [PER-2d], [PER-4c], [MEM-3c]). Every new or renamed log line then needed a spec bump and an acceptance scenario, and event names such as `event=chamber_unloaded` spread into scenario text where they read as implementation. Debug detail, such as the line for each storage write or truncation, became contract nobody outside the project relies on.

What an operator does rely on is narrower. Lines have one parseable form, `log_level` filters them, a request id ties them to a response ([CONF-4] to [CONF-4g]); secrets and cookies never appear ([CHAM-3g], [CHAM-4l]); and acknowledged ops that are lost are reported loudly, since that is the one event an operator must act on.

## Decision

The catalog leaves the spec. The ten statements above become tombstones; event names, levels and fields live in the code and are tested by Odin unit tests next to the code that logs them. The spec keeps the log contract, the never-log rules and the data-loss duties: a graceful stop that cannot write acknowledged ops ([PER-7b]) and a write that drops them, by a permanent failure or because the chamber's directory was removed ([PER-2f]), are logged at error with the chamber's id and how many ops were lost, without fixing the line's event name. [CONF-4f] and [CONF-4g] are reworded so they no longer name events.

Acceptance scenarios may still use log lines as sync points and probes for state nothing else exposes (a write, an unload, an eviction, a truncation), but their text names the behavior; event names stay in step code (`spec/vtt-testing.md`).

Removing a chamber's directory while it holds unwritten ops now counts as a loss and is logged at error, not warn: the operator who deletes a live chamber sees how many acknowledged ops went with it, and an accidental removal is loud.

## Alternatives

- **Keep the catalog in the spec.** Every log tweak stays a spec change and a scenario, and debug detail stays contract. Rejected for the churn, and because nothing outside the project consumes the catalog.
- **Move the catalog to an informative appendix.** Nothing checks an appendix, so it drifts from the code. Rejected.
- **Observe unloads, flushes and truncations by reading storage from steps.** Breaks the black-box rule that scenarios never read storage files. Rejected by the user.

## Consequences

Log lines can be added, renamed or re-levelled with an Odin test and no spec bump. An operator's log-based alerting has no compatibility promise beyond the error lines for lost ops and the line form of [CONF-4]. Scenarios that observe invisible state still depend on particular events, but only through `tests/steps/server_log.py`, so a rename touches one constant. Revisit if a metrics or status endpoint appears, which would replace the log as the probe for unloads and evictions.
