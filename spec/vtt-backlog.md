# VTT — Backlog

Work noticed along the way that does not belong in the current change and needs no human decision to start: a refactoring follow-up, a bug found next to the one being fixed, a cleanup left for later. It never blocks the gate. What does block a branch goes in `spec/vtt-defects.md`.

Each entry is one line, newest last:

`- date | kind | where | what and why | status`

`kind` is `refactor`, `bug`, `chore`, or `flake`. The gate adds a `flake` line each time a scenario fails and then passes on retry; the third sighting of one scenario also opens a `defect` in `spec/vtt-defects.md`, which blocks the gate. Delete a scenario's `flake` lines when its cause is fixed. `where` is a path, scenario or ID, or `no scenario`. `status` is `todo` or `done <date>`; delete a finished entry once its commit is on `main`.

List what is left with `grep '| todo$' spec/vtt-backlog.md`.

## Entries

- 2026-12-14 | flake | `ui.feature`: The popover opens below a wrapped tool bar | failed, then passed on retry | todo
- 2026-12-14 | bug | PER-7 | connection threads keep serving during `writer_stop`, so an op acknowledged after the writer's last pass is never written or counted (`server/src/main.odin`, `server/src/store/writer.odin`) | todo
- 2026-12-14 | chore | PER-2c | no metric says a chamber's storage is behind memory; a gauge would let an operator alert on it | todo
- 2026-12-15 | flake | `ui.feature`: A double-click on the legend keeps the note edit | failed, then passed on retry | todo
- 2026-12-15 | flake | `ui.feature`: Another copy restarts the confirmation | failed, then passed on retry | todo
