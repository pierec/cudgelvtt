# 0039. The client's entries share one script chunk

- **Status:** Proposed
- **Date:** 2026-11-15

## Context

Vite builds three entry scripts, `landing.js`, `join.js` and `board.js`, and names any chunk they share `shared.js`, but until now no module was imported by two entries, so the server embedded and served only the three entries. [UI-14e] makes the landing and join pages apply the remembered display name right after the join, through the same naming module and `POST /c/{id}/name` call the board uses for [UI-14b]. Rollup puts a module imported by several entries into a shared chunk that the entries import as `./shared.js`, and the pages broke because the server answered it with `not_found`.

## Decision

The server embeds `out/client/shared.js` with `#load` and serves it at `/static/shared.js` as JavaScript, like the entries. The entries keep importing the naming module from `src/state/naming.ts` instead of copying it.

## Alternatives

- **Copy the remembered-name logic into each entry.** It keeps every entry self-contained with no server change, but it repeats the `localStorage` key, the lost-soul pattern and the name request in three places, which can drift apart silently.
- **Build each entry in its own Vite build.** Modules would be inlined per entry, with no chunk to serve, but the build would get several configurations and run Vite three times for a 4 KB saving.

## Consequences

Entries can share modules freely, at the cost of one more request per page. `#load` fails the server build if no module is shared any more, which means removing `shared.js` from `static_asset`. If two entry sets shared different modules, Rollup would emit a second chunk, `shared2.js`, which the server does not serve. In that case, revisit with a `manualChunks` rule or the per-entry builds above.
