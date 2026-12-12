# 0076. Structure the client as layers, with a chamber of pieces

- **Status:** Accepted
- **Date:** 2026-12-12

## Context

ADR 0052 split the client's store into pieces, and ADR 0059 renamed its events. The pieces have since grown in number, and 0052's lists are wrong in places. Accepted records cannot be edited, so this one restates the whole factoring and replaces both.

## Decision

The rules bind later changes. The piece table describes the client on the date above; after that the constructors are its source, and a new piece that follows the rules needs no new record.

### Layers

Each layer may use the ones below it. `make check-arch` enforces the last column.

| Layer | Holds | May not import or touch |
|---|---|---|
| `board/` | widgets and input | `state/wiring` |
| `state/` | the chamber and its pieces | `board/`, `render/animation`, `render/paint`, browser globals |
| `tools/`, `render/` | tools; render list and painting | `state/`, `board/`; `render/` also no Svelte |
| `domain/` | the model and its rules | Svelte, `document`, `window` |

Within `state/`, the `sync*` and `selection*` files import only `emitter`, and `board*` only `sync` and `emitter`. Only `chamber.svelte.ts` imports the wiring. A tool sees the chamber only through the `ToolContext` that `Interaction` builds.

### Pieces

`Chamber` builds these and exposes them as readonly fields. A piece owns its state, and no other piece writes it.

| Piece | Owns | Takes pieces | Gets from `Chamber` |
|---|---|---|---|
| `Sync` | committed model, op queue, undo history, event stream | | |
| `Selection` | selected ids | | |
| `Board` | objects as shown, layout, view | `Sync` | `markers` |
| `UnconfirmedOps` | ops the server has not confirmed | `Sync` | |
| `ImageAdds` | image adds until they settle | `Sync`, `Board`, `Selection` | `submit` |
| `Edits` | commands on objects | `Sync`, `Board`, `Selection`, `ImageAdds` | `grid` |
| `HeldNotes` | note text held while edits are paused | `Sync`, `Board`, `Edits` | |
| `Notices` (two: `notices`, `playful`) | expiring notices | | |
| `Beckons` | lit beckons; sending and following them | `Sync`, `Board`, `playful` | |
| `Interaction` | tool, style, snapping, gesture, mode | `Sync`, `Board`, `Selection`, `Edits`, `ImageAdds`, `Beckons` | |
| `NoteEditor` | the note page's edit | | `note`, `commitText` |
| `Naming` | the lost-soul naming flow | | `rename`, `refused` |

### How pieces talk

1. **Call or listen**, when one piece takes the other. The dependencies have no cycle.
2. **A wiring rule** in `state/wiring/`, when one piece's event changes another. It sits in the file of the piece it changes, cites its spec IDs and has a unit test.
3. **An injected function**, when a piece needs an answer or a command and taking the other piece would close a cycle or break an import rule. `NoteEditor` and `Naming` take no piece by choice. `markers`, `submit` and `grid` reach pieces built later, so nothing may call them during construction.

### Where code goes

| Code that | Goes in |
|---|---|
| keeps state, decides, sends or awaits | a piece |
| reacts to another piece's event, with no dependency between them | a wiring rule |
| only forwards or gathers across pieces that cannot take each other, or to a port | `Chamber` (today `undo`, `redo`, `marks`, `rejoin`, the marker look) |
| needs the browser | a port in `state/ports.ts`, implemented by the entry file |
| renders state for widgets | a rune class in a `.svelte.ts` file; otherwise plain TypeScript |

### Events

Pieces announce changes through synchronous `Emitter<T>`s (`state/emitter.ts`). In client code "signal" means only the product's signals and `AbortSignal`.

- Listeners run in subscription order and may emit in turn. Each must be correct when re-entered, and none may rely on its place among one emitter's listeners.
- An event carries what its listeners need, so they do not read state another listener may have changed.
- These orders are guaranteed, and full-chamber tests cover the chains:
  - `Sync` announces an op as applied before it settles.
  - `Board` announces `opShown` after laying the op out, with the render list from before.
  - `Interaction` announces `pressed` before a gesture starts, and `toolChanged` before the tool switches.
  - `NoteEditor.finish` clears the edit before committing it. A commit for an object the board no longer shows sends nothing.

### Lifecycle

`Chamber.dispose()` leaves nothing running or reacting, and a second call does nothing. It closes `Sync`, removes the wiring, disposes the pieces and silences the skull. A piece that subscribes, or starts anything that outlives a call, releases it in its own `dispose()`. Widgets release their own. Nothing in the product calls it yet, and `pagehide` must not: a page restored from the back-forward cache would have a closed chamber.

## Alternatives

- **Supersede only the stale parts of 0052.** A reader would have to merge three records. Rejected.
- **Allow `Chamber` no methods of its own.** `marks`, `undo` and `rejoin` would each need a new piece or a forbidden dependency. Rejected.
- **Inject `beckon` into `Interaction`.** Taking `Beckons` closes no cycle and breaks no rule. Rejected.

## Consequences

One record describes the client. Its piece table will fall behind the code, which is why only the rules bind. Revisit if a rule comes to depend on listener order, if many wiring rules link the same two pieces, or if `Chamber`'s methods start to keep state or decide.
