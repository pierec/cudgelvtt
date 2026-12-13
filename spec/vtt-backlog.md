# VTT — Backlog

Work noticed along the way that does not belong in the current change and needs no human decision to start: a refactoring follow-up, a bug found next to the one being fixed, a cleanup left for later. It never blocks the gate. What does block a branch goes in `spec/vtt-defects.md`.

Each entry is one line, newest last:

`- date | kind | where | what and why | status`

`kind` is `refactor`, `bug`, `chore`, or `flake`. The gate adds a `flake` line each time a scenario fails and then passes on retry; the third sighting of one scenario also opens a `defect` in `spec/vtt-defects.md`, which blocks the gate. Delete a scenario's `flake` lines when its cause is fixed. `where` is a path, scenario or ID, or `no scenario`. `status` is `todo` or `done <date>`; delete a finished entry once its commit is on `main`.

List what is left with `grep '| todo$' spec/vtt-backlog.md`.

## Entries

- 2026-12-12 | flake | `ui.feature`: A ten-millisecond GIF frame lasts 100 ms | failed, then passed on retry | todo
- 2026-12-12 | bug | `tests/test_harness_readiness.py` | `test_harness_allocates_distinct_ports` failed once in a full run with no listening ports seen for the server; passed in the run before | todo
- 2026-12-13 | flake | `cham.feature`: An expired session is refused | failed, then passed on retry | todo
- 2026-12-13 | bug | [UI-5q] | An image upload that finishes while this seat's action touching its placeholder is still unanswered sends the add with that action's change, so if the action is then refused the image lands where the refused action put it, and for a refused drawn frame its add is refused too | todo
- 2026-12-13 | bug | [UI-99h] | A drop-point marker holds a world point until its box shows, so a move of the room, hex or frame around it, by any member, does not carry it as [UI-5q] carries a placeholder's box | todo
- 2026-12-13 | bug | [FRAME-4] | Another member's drawn frame cannot name this seat's world-parented image placeholder inside it, so the placeholder's add lands world-parented, where an image added before the frame would have been taken in | todo
- 2026-12-13 | bug | `client/src/domain/lines.ts` | A line end released on an image placeholder whose add op is not yet issued attaches to it, so by reading the code the line's add names an id the server does not know and is refused with `invalid_attachment` ([OPS-10y], [LINE-5]); unverified | done 2026-12-13
- 2026-12-13 | bug | [UI-5q] | A placeholder's change from a one-`update` action that the outbox merges into a later one ([SYNC-16c]) takes effect when the merge happens, so if the merged op is refused the placeholder keeps the earlier move while the rest goes back | todo
- 2026-12-13 | bug | [UI-5q] | An action moving a placeholder into a container that another member deletes after it, both inside one resync, is dropped, where the image would have been released to the world (frame) or deleted (room) | todo
- 2026-12-13 | flake | `ui.feature`: A hidden page resumes the same GIF run | failed, then passed on retry | todo
