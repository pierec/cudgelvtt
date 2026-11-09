# VTT — Parked Work

Work the agents could not finish without a human decision: suspected defects in a scenario or the spec, slices that used up their attempts, and scenarios that passed only on retry. A parked scenario stays red, so a milestone cannot finish until its entries here are resolved.

Each entry is one line, newest last:

`- date | kind | scenario or IDs | reasoning and proposed fix | status`

`kind` is `defect`, `stuck`, or `flake`. `status` is `open` or how it was resolved.

## Entries

- 2026-11-09 | defect | no scenario (CHAM-1, API-4) | `OPTIONS * HTTP/1.1` with `Content-Length: -1`, a chunked trailer, or many chunks kills the server: pinned odin-http answers it itself and drains the body through the crashing path before any handler runs, so `src/web` cannot intercept it (ADR 0008). Caddy shields it; a directly exposed server stays vulnerable. Proposed fix: either make a reverse proxy mandatory for untrusted networks, or carry a small patch of odin-http (or upstream one) | open
- 2026-11-09 | defect | PER-2b, PER-7 | When storage keeps failing through a graceful stop, PER-2b (acknowledged ops MUST be written before stopping) and PER-7 (exit status 0, no exception) cannot both hold, and the spec does not say what a supervisor should see. ADR 0009 currently exits 0 and logs `event=chamber_ops_lost` with the chamber and count, so a supervisor watching only the exit status misses the loss. Proposed fix: amend PER-7 to choose one of exit 0 with the log line, a non-zero status on loss, or waiting longer | open
