# 0031. Rebuild the client in TypeScript, Svelte and Vite

- **Status:** Proposed
- **Date:** 2026-11-13

## Context

`spec/vtt-plan.md` fixed the client as vanilla ES modules with no build step, embedded in the binary one file at a time. By the end of M4 it had grown to about 3.9k lines in eight modules: nothing typed, no unit tests, nothing minified, and a widget module (0025) and a controller that kept growing. The acceptance suite drives the browser only through ARIA roles and names, the global `fetch`, and `window.__vtt` ([UI-13]), so the client can be rebuilt behind it without changing a scenario.

## Decision

- Write the client in strict TypeScript (`noUncheckedIndexedAccess`), build it with Vite into `out/client/`, and let the binary `#load` that output. `make build` runs the client build first.
- Use Svelte 5 for the widgets around the canvas. The board's contents stay on a single Canvas2D surface, drawn imperatively, because steps sample its pixels and drive gestures on it.
- Keep the domain framework-free: `client/src/domain` imports no Svelte and touches no `document` or `window`, enforced by `make check-arch`. Rendering is split into a pure `layout` (model to render list, in world coordinates), a dumb `paint`, and a pure `pick`. `window.__vtt.renderList` is the exact list painted.
- Unit-test the domain and the layout with Vitest, as the client's inner loop beside the Odin unit tests.
- Treat the npm toolchain as a supply-chain surface: six exact-pinned dev dependencies, a committed lockfile installed only with `npm ci`, `client/.npmrc` refusing releases younger than 7 days and install scripts, `tools/lockfile_check.py` and `npm audit signatures` in every gate, the advisory audit under `FINAL=1`, Node and npm pinned through `engines` and `.nvmrc`. Only the compiled Svelte runtime reaches browsers.
- Member-supplied text reaches the DOM only through text bindings; `{@html}` is banned by `make check-arch`. Colors are set only through `background-color` or the canvas fill.

This supersedes 0025.

## Alternatives

- **Retrofit the vanilla modules** with JSDoc types and `tsc --checkJs`: no build step, but the widgets stay hand-wired DOM and the controller keeps growing.
- **TypeScript without a framework:** types and tests, but the DOM widgets would still be imperative code that Svelte compiles away for a small runtime.
- **React or Preact:** a larger runtime and dependency tree for the same widget set, and no advantage for a canvas-first page.
- **SVG or DOM objects for the board:** would break the pixel sampling and the render-list contract the suite relies on.

## Consequences

- Building the binary now needs Node and npm at the pinned versions, and a clean clone downloads the lockfile's packages once.
- The client gets types, unit tests and a minified bundle; the server-rendered pages keep their placeholders and only reference the bundle.
- Adding or bumping a client dependency is its own `chore(deps)` commit and needs the user's approval.
- Revisit if the dependency set grows beyond the six packages, or if Svelte's runtime or the build becomes the bottleneck.
