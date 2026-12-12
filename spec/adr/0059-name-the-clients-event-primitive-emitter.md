# 0059. Name the client's event primitive Emitter

- **Status:** Superseded by 0076
- **Date:** 2026-11-27

## Context

ADR 0052 has the client's pieces announce changes through synchronous events built on `state/signal.ts`: a `Signal<T>` made by `createSignal`, with `emit(value)` and `on(listener) → unsubscribe`. Since ADR 0058, "signal" also names a product concept: ephemeral member input such as a beckon, carried on its own route and event. The two meanings now meet in the same client code, since the sync piece receives signals from the server and announces events through `Signal`s.

## Decision

- `state/signal.ts` becomes `state/emitter.ts`, `Signal<T>` becomes `Emitter<T>` and `createSignal` becomes `createEmitter`. `Listenable<T>`, `Listener<T>`, `Unsubscribe` and `unsubscribeAll` keep their names.
- Read ADR 0052's "signal" as "emitter" wherever it means this primitive, including its import rules: `src/state/sync*` and `src/state/selection*` import nothing from `src/state` except `emitter`, and `src/state/board*` imports only `sync` and `emitter`. The rest of 0052 stands, including its ordering and re-entrancy rules for listeners.
- In client code, "signal" means only the product's signals and the DOM's `AbortSignal`.

This supersedes only ADR 0052's name for the primitive. ADR 0058's remark that the client's in-process `Signal<T>` shares the word no longer applies.

## Alternatives

- **Keep `Signal` and qualify the product concept.** Would leave one word with two meanings in the sync piece, which handles both. Rejected.
- **`Event<T>`.** Clashes with the DOM's `Event`. Rejected.
- **Leave 0052 as history and record nothing.** A rename doesn't change the decision, but a reader of 0052 would look for a `state/signal.ts` that is gone. Rejected for this short pointer.

## Consequences

The client's code and ADR 0058 can use "signal" in one sense. ADR 0052's text still says "signal", so readers need this record to map it.
