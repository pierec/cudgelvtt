# 0026. A chamber-scoped join beside the obol-only join

- **Status:** Proposed
- **Date:** 2026-11-12

## Context

ADR 0023 moved joining to `POST /join {obol}`: the obol carries its chamber id, so the server admits to whichever chamber the obol names. That suits the landing page, where a visitor has only the obol.

The join form at `GET /c/{id}` also posts there. A visitor on one chamber's join form who pastes an obol for another chamber is admitted to that other chamber and sent there, when they meant to enter this one. The page they asked for and the chamber they land in silently differ.

## Decision

Add `POST /c/{id}/join {obol}` ([CHAM-4h]). It joins exactly like `POST /join`, with the same reply, cookie and lost-soul name, but only into the chamber at its path. The core compares the normalized obol's chamber id with the path's canonical id; an obol for any other chamber is rejected with 403 `invalid_obol` and no session is issued, the same answer as any other obol that does not open this chamber. The join form posts to it. `POST /join` stays for the landing page.

## Alternatives

- **Check in the join page's script before posting.** Nothing on the server would enforce it, so any other client, or a page without the check, would still be admitted elsewhere, and the rule would be testable only through a browser. Domain rules belong in the core.
- **Pass the expected chamber as an optional field of `POST /join`.** One route, but its meaning would depend on an optional field, and the route table could no longer say which chamber a join admits to.
- **A distinct error such as `other_chamber`.** It would allow a more specific message, but to a visitor on this chamber's page it is the same mistake as any bad obol, and [CHAM-4] deliberately gives every bad obol one answer.

## Consequences

Two join routes share one core join with an optional expected chamber. Like every `/c/{id}` route, the scoped join answers 404 `unknown_chamber` when its path names no chamber ([CHAM-6c]); ADR 0023's single `invalid_obol` answer covers the chamber an obol names, not the one a path names, which `GET /c/{id}` already reveals. The join form needs no logic of its own beyond posting to its own chamber. `POST /c/{id}/join` existed before v0.14 with a different body; it returns with the `ID-SECRET` obol, and [CHAM-2c] stays withdrawn because the obol, not the path, still identifies the chamber.
