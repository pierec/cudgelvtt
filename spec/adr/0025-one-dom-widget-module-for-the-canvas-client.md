# 0025. One DOM widget module for the canvas client

- **Status:** Superseded by 0031
- **Date:** 2026-11-11

## Context

`spec/vtt-plan.md` fixes the client at `canvas.js`, `model.js`, `renderer.js` and `sync.js`. None of them is the place for DOM widgets: `renderer.js` draws on the canvas, `model.js` and `sync.js` are free of the DOM. The note editor ([UI-4]), the roster ([PRES-2]) and the label popover needed by [UI-12] are DOM elements, and the popover, top bar, share panel and notices follow.

## Decision

Add one module, `dom.js`, for the widgets built from DOM elements around the canvas. It takes state as arguments and reports changes through callbacks; it holds no board state. It sets member-supplied values only through `textContent`, `value`, and single style properties (`backgroundColor`, never the `background` shorthand, which accepts `url()`).

## Alternatives

- Put the widgets in `canvas.js`: it is already the controller and would grow with every panel.
- One module per widget: the sprawl the plan's 3-module discipline guards against.

## Consequences

The plan's "hard 3-module discipline" mitigation is relaxed to four modules plus the controller. `dom.js` depends on the renderer's layout constants (note padding, line height, default size), so a change to note layout touches both. `canvas.js` stays the wiring. If `dom.js` grows large, split it by widget in a new record.
