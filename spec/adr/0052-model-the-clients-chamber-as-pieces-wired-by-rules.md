# 0052. Model the client's chamber as pieces wired by rules

- **Status:** Superseded by 0076
- **Date:** 2026-11-22

## Context

The client's interaction layer hangs off one `BoardStore` of about 750 lines. Every widget, every tool and the canvas take the whole store, which holds the committed model, the previews, the selection, the tool and its gesture, the note edit, the naming flow, the notices, the animator and the event stream. The links between these parts are implicit and no type states them: setting the selection can commit a note edit, `refresh()` prunes the selection and drops a vanished note's edit, `selectTool()` finishes the note and abandons a polygon, and the animation policy works only because it runs before the relayout. The store reaches into the DOM (`document`, `location`, `setTimeout`, `Audio`) and imports render and animation, so its one unit test stubs globals to reach it, and there are none for the gesture, click and handle tools that call it 56 times.

The glossary (v0.71) now names the chamber as one seat holds it and the board as the chamber one seat shows, so the code can be split along those names.

## Decision

- `BoardStore` becomes the client's `Chamber`, built by `createChamber(chamberPath, ports)`. It is a composition root with no logic of its own, holding the pieces `Sync`, `Board`, `Selection`, `Edits`, `Interaction`, `NoteEditor`, `Naming` and `Notices<T>` as readonly fields. The widget `Board.svelte` becomes `ChamberPage.svelte`.
- Each piece owns its own state. No piece writes another piece's fields; it calls methods. `Sync` and `Selection` depend on no piece, `Board` on `Sync`, `Edits` on `Sync`, `Board` and `Selection`, and `Interaction` on those four. `NoteEditor`, `Naming` and `Notices` depend on none.
- A piece calls the pieces it depends on and listens to their signals to keep its own state: `Board` shows `Sync`'s model by listening to `opApplied` and `snapshot`, and `Edits` forgets a settled delete by listening to `settled`.
- Between pieces with no dependency between them there are two kinds of link, and no other:
  - A reaction, where one piece's event changes another piece's state, is a rule named in `state/wiring/`, with a comment citing its spec IDs and a unit test each. A rule lives in the file of the piece it changes (`notes.ts`, `selection.ts`, ...), so that file lists everything outside the piece that can change it. The rule calls a method named after what it does (`notes.dropIfGone(shown)`), not after the event it heard. Only `Chamber` imports the wiring, through `state/wiring/index.ts`.
  - A command or query that a piece needs to do its own job, and would otherwise reach a piece it must not depend on, is a function `Chamber` injects. These are all of them: `NoteEditor.note` reads the note the board shows, `NoteEditor.commitText` sends the edit through `Edits`, `Naming.rename` and `Naming.refused` go to `Sync`, and `Edits.grid` reads `Interaction`'s snapping. `Edits.grid` is a closure that works only because it is first called after `Interaction` is built. A new injected function is added to this list.
- The browser comes in as ports (`state/ports.ts`): measure, fetch, a timer whose run can be cancelled, navigation, sound and storage. The page's visibility and the viewport are the canvas's own: it animates the ops the chamber shows, and it gives the widgets over the board a viewport in place of the canvas element. The entry file builds the ports' browser implementations, so the chamber's pieces run under Vitest with no stubbed globals. Storage is a port too, so nothing in `state/` touches the browser's globals.
- Pieces announce changes through synchronous events built on `state/signal.ts` (`emit(value)`, `on(listener) → unsubscribe`). A signal calls its listeners in the order they subscribed, and a listener's calls may emit other signals before it returns, so one event can run a chain of rules. For example, selecting another object ends a note edit, whose commit lays the board out again and prunes the selection, all before the first rule returns. Every listener must stay correct when a signal fires inside another listener, and no rule may rely on its place among one signal's listeners. An event carries what its listeners need, such as the render list from before an op, so that a listener does not read state an earlier listener may have changed. These timing constraints exist today, and full-chamber tests cover the chains:
  - `Board` announces `opShown` only after it has laid the op out, carrying the render list from before it. The selection of this seat's own echoed add listens to `opShown`, not to `Sync`'s `opApplied`. Selecting can end a note edit, and the commit lays the board out again, which must not happen before the board has kept the layout from before the op for its animations.
  - `Sync` announces an echoed op as applied before it settles, so the echo is selected before `settled` forgets the add.
  - `Interaction` announces `pressed` before the press starts a gesture, and `toolChanged` before it switches tool. The note edit is therefore committed before the gesture reads the board, and before the tool changes.
  - `Board.changed` has two listeners: one prunes the selection, the other drops a vanished note's edit. Either may run first. When pruning ends the edit through the selection, `NoteEditor.finish` sends nothing, because it reads the note from the board as it now shows. `Edits.commitProps` likewise sends nothing for an object the board no longer shows.
  - `NoteEditor.finish` clears the edit before committing it, so the layout its commit causes finds no edit to end.
- Runes only where widgets render state: a piece widgets read is a class in a `.svelte.ts` file; a piece with no rendered state is plain TypeScript.

The layering is widgets → chamber → tools and render → domain. The tools live in `src/tools` and see the chamber only through the `ToolContext` that `Interaction` builds for them, defined in `src/tools` with the `Tool` union. `make check-arch` gains these rules:

- `src/state` imports nothing from `render/animation`, `render/paint` or `board/`.
- `src/state/sync*` and `src/state/selection*` import nothing else from `src/state` except `signal`.
- `src/state/board*` imports only `sync` and `signal` from `src/state`.
- `src/tools` imports nothing from `state/` or `board/`.
- No file in `src/state` mentions `document`, `window`, `location`, `localStorage`, `setTimeout` or `Audio`; the ports own them.
- Only `src/state/chamber.svelte.ts` imports `wiring` or a file in it within `src`, outside `src/state/wiring` itself.

The split lands one piece per commit on one branch, the acceptance suite green after each. No wire, storage or dependency change.

## Alternatives

- **Keep one store and add unit tests.** The tests would have to stub the DOM and set up the whole store for each rule, and the implicit links would stay implicit. Rejected.
- **A global event bus.** Decouples the senders from the receivers, but hides who listens to what and makes listener order a hidden contract, which is the problem today. Rejected for typed signals owned by each piece and wired in one file.
- **A state library.** Would add a client dependency, which needs the user's approval, for what Svelte runes and a 30-line signal already do. Rejected.

## Consequences

Each piece and each rule is unit-tested with fake ports, and a widget or tool takes only what it uses. The cost is more files and an indirection: a rule is no longer next to the state it touches, but in `wiring/`. A new reaction between pieces must be added as a named rule, never as a call from one piece into another's fields, and a new injected function must be added to the list above.

A chamber has a lifecycle, so that it can be discarded while the page stays, for example to switch chambers or to accept a hot update. `Chamber.dispose()` leaves nothing of it running or reacting:

- It closes `Sync`'s event stream, aborting the open stream and the wait before any reconnect. A closed `Sync` takes in no frame, announces no settled op, opens no stream again, and posts no op: one already posted is left to finish, and one queued behind it or submitted later is never sent.
- It removes the wiring, through the one function `installWiring` returns. Each rule returns its unsubscribe functions, and each rule file returns its rules' list.
- It ends the subscriptions that `Board` and `Edits` make to `Sync` in their constructors.
- It cancels every notice's expiry, through the function the timer port returns.
- It silences the skull's clip, if one is playing.

A second call does nothing. A piece that subscribes in its constructor, or starts through a port anything that outlives the call, keeps what ends it and releases it in its own `dispose()`, which `Chamber.dispose()` calls. Widgets release what they hold when they are destroyed.

Nothing in the product calls `dispose()` yet. Rejoining navigates to a new page, and the entry file accepts no hot update. The entry file does not dispose the chamber on `pagehide` either: a page that enters the back-forward cache would come back with its chamber closed, and the browser releases everything of a page it unloads.

Revisit this record if a rule comes to depend on its place among a signal's listeners, which would mean a piece boundary is wrong. Revisit it as well if many rules link the same two pieces, which suggests their boundary is in the wrong place. Merging the two pieces, or moving the behavior into one of them, is then better than adding more rules.
