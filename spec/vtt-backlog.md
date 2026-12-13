# VTT — Backlog

Work noticed along the way that does not belong in the current change and needs no human decision to start: a refactoring follow-up, a bug found next to the one being fixed, a cleanup left for later. It never blocks the gate. What does block a branch goes in `spec/vtt-defects.md`.

Each entry is one line, newest last:

`- date | kind | where | what and why | status`

`kind` is `refactor`, `bug`, `chore`, or `flake`. The gate adds a `flake` line each time a scenario fails and then passes on retry; the third sighting of one scenario also opens a `defect` in `spec/vtt-defects.md`, which blocks the gate. Delete a scenario's `flake` lines when its cause is fixed. `where` is a path, scenario or ID, or `no scenario`. `status` is `todo` or `done <date>`; delete a finished entry once its commit is on `main`.

List what is left with `grep '| todo$' spec/vtt-backlog.md`.

## Entries

- 2026-12-12 | flake | `ui.feature`: A ten-millisecond GIF frame lasts 100 ms | failed, then passed on retry | todo
- 2026-12-12 | bug | `tests/test_harness_readiness.py` | `test_harness_allocates_distinct_ports` failed once in a full run with no listening ports seen for the server; passed in the run before | todo
- 2026-12-12 | bug | no scenario | Another member's resize or polygon edit of the room, hex or frame holding this seat's image placeholder before its add op is issued shifts the placeholder in the world, since their batch cannot name it; [UI-5q] covers only this seat's own edits | todo
- 2026-12-12 | chore | no scenario | Image placeholders moved in a group drag ([UI-37]) or adopted by a drawn frame ([FRAME-4]) while connected travel in their add op through the same send as [UI-5l], but no statement or scenario pins either case | todo
- 2026-12-12 | bug | no scenario | A resize or polygon edit the server refuses, made while an image placeholder sits in its room, hex or frame before the add op is issued, reverts the container but leaves the placeholder offset against the moved anchor, so it shifts; drags do this too | todo
- 2026-12-12 | bug | `client/src/tools/select-gestures.ts` | A drag of a pasted image's drop-point marker refused while edits are paused puts it back at its grid-snapped point rather than the raw paste point, so its box could land up to half a grid step off if the connection returns before the file is read | todo
- 2026-12-13 | flake | `cham.feature`: An expired session is refused | failed, then passed on retry | todo
