# 0036. Board copy uses the system clipboard

- **Status:** Accepted
- **Date:** 2026-11-15

## Context

A common way to bring a picture onto the board is to grab part of a module PDF with the system screenshot tool. That leaves an image on the system clipboard, but the board only accepts images dropped as files ([UI-5]). Ctrl/Cmd+V already pastes a board object, copied into a private in-tab holder ([UI-34b]). If images arrived through the system clipboard while objects stayed in the tab, Ctrl/Cmd+V would read from two sources, and one of them would need to win even when it was copied earlier.

## Decision

- Copy and paste on the board use the native `copy` and `paste` events instead of keydown commands. They carry the clipboard synchronously and need no permission prompt, and the browser's own Edit menu works too.
- Copying one object writes it to the system clipboard under `application/x-cudgelvtt+json`, as `{v: 1, chamber, clipping}`. Writing replaces everything the clipboard held, so whatever was copied last, object or image, is what Ctrl/Cmd+V pastes ([UI-34m]). There is no `text/plain` flavour, so pasting into another application or a note never shows JSON.
- On paste, a clipping of this type wins. Otherwise the first `image/*` file is uploaded and placed as a pasted object is ([UI-5b]). Otherwise nothing happens.
- Clipboard text is untrusted. The client checks its structure before pasting, and the server validates the resulting ops as it validates every op.
- A clipping pastes into any chamber. An image's `file` exists only in its own chamber ([OPS-10q]), so a clipping holding one is refused, with a notice, outside the chamber named in its payload ([UI-34n]).

## Alternatives

- **Keep the in-tab holder and add image paste.** Two sources would need a precedence rule, and both fixed rules surprise: a stale screenshot overrides a fresh object copy, or a held object hides a fresh screenshot until reload.
- **Async Clipboard API (`navigator.clipboard.read`/`write`) on keydown.** Reading prompts for permission in Firefox and Safari, and custom formats need the Chromium-only `web ` prefix.
- **Re-upload images when pasting into another chamber.** This would need the source chamber's session and bytes. It is too much machinery for a rare case.

## Consequences

- A copy now outlasts a reload and reaches other tabs and chambers. Rooms, notes, POIs and lines carry over between chambers.
- Copying an object overwrites whatever the member had on the system clipboard, as copying does in any application.
- The acceptance harness shares one clipboard across browser contexts, so each scenario starts with it cleared.
- **Revisit** if images should travel between chambers: re-uploading the bytes at paste time would lift [UI-34n]'s refusal.
