# 0054. Cache skull clips and uploaded images in the browser

- **Status:** Accepted
- **Date:** 2026-11-25

## Context

Every `/static/` response used to carry `Cache-Control: no-cache` and a strong ETag taken from its bytes, so a repeat visit revalidated and transferred no body ([API-10] to [API-10d], decision log v0.73). Fonts and scripts still work that way. Skull clips are played through fresh media elements, so each play made a range GET; a browser cache can answer that GET from its own store, so the media element sees a 206 even though no request reaches the binary.

v0.83 answered that with a seat-held cache of clip bytes in `localStorage`, decoded through `AudioContext` and played through a `MediaStream`. A throwaway experiment with the original `new Audio` and `Cache-Control: private, max-age=3600` on clips showed one server request per scenario while Playwright still saw a cache-served 206 on the second play. The client-held bytes, decoder and stream are stricter than the goal of avoiding a re-fetch.

Uploaded images have their own session-scoped route and hash-named files. They are member content, and the operator normally terminates TLS at a reverse proxy outside the binary. The user accepted on 2026-11-25 that a month of browser freshness is worth the stale view it can cause: a deleted image, or clip bytes changed in a later binary, can remain visible from one browser's cache until the month ends. Hash image names keep edits fresh. `private` still keeps shared caches out, and deletion is not an access-control boundary in a chamber with no roles.

## Decision

Skull clip responses and uploaded image responses carry `Cache-Control: private, max-age=2592000, immutable` and a strong ETag. Clip ETags come from the asset bytes; image ETags come from the quoted SHA-256 hex filename. While the browser's copy is fresh, neither a later skull toggle, a page reload, nor another image view sends a request to the server; after the month, a conditional request still follows [API-10b] or [API-10f]. The session check still runs before any image response ([CHAM-6]).

[API-10] now excludes skull clips from the `no-cache` rule; [API-10h] names the clip header, [API-10e] changes the image header, and [API-10i] names the browser behavior for images. [SKULL-20] and [SKULL-21] count requests to the server, not media-element responses. The server logs one probe event per static-clip or image request; event names stay in step code under ADR 0043.

Asset URLs do not change. A browser may evict a cached asset earlier than a month; the freshness lifetime is an upper bound on reuse without contact, not a promise of storage.

## Alternatives

- **Keep `no-cache` with byte-derived ETags.** Avoids stale clips and deleted images, and needs no header change, but the browser still contacts the server on every play or view. Rejected.
- **Keep clip bytes in the seat's `localStorage`, decode with `AudioContext`, play through a `MediaStream`.** Avoids even a cache-served 206, but stores base64 media in a second persistent store, costs a decoder per page load, and is unnecessary to avoid network transfers. Withdrawn from ADR 0055 and folded here.
- **Hash clip filenames and mark those URLs immutable.** Keeps freshness safe across binary upgrades, but changes Vite output naming, the compile-time server asset switch, the client clip list, test fixtures and wire URLs. Rejected for five rarely changed built-in clips.
- **Give images `private, no-cache` only.** Makes deletion and session checks take effect on the next view, but contacts the server on every image view. Rejected in favor of the accepted month of browser freshness.
- **Share one month-long lifetime with every `/static/` asset.** Uniform, but a changed board bundle would be sticky for returning members; the earlier unique-name idea was dropped for this reason. Rejected.
- **Omit `private`.** A proxy could store member art and serve it without the session check. Rejected.

## Consequences

The web adapter sets the same freshness header on clip and image responses; the core and storage port do not change. While a copy is fresh, the binary sees no clip or image request, so the step layer counts server-side probe events rather than Playwright's cache-served responses. A changed clip, or an image removed from the chamber, can remain visible in one member's browser for up to a month; `private` prevents that copy from reaching a shared cache. Revisit this record if deleted content becomes an access-control boundary, if clips start changing with every release, or if the operator needs proxy-side caching of member art.
