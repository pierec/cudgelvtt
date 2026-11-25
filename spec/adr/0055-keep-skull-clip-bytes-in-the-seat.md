# 0055. Keep skull clip bytes in the seat

- **Status:** Superseded by 0054
- **Date:** 2026-11-25

## Context

[SKULL-15] lets each client pick a clip from a built-in bank on each applied toggle. The clips are static assets with byte-derived ETags and fixed URLs ([API-10] to [API-10d]), and a toggle plays one through a fresh media element. Each new element makes its own range GET, so the same clip's whole body crosses the wire on every play, including after a reload. [SKULL-20] and [SKULL-21] now require one body download per clip per seat.

A browser cache does not by itself settle this: revalidation can avoid transferring the body, but the media element still receives a partial-content response built from the cached bytes, and a new element makes that request on every play. The requirement is about the body, not about how many requests the browser makes.

## Decision

On the first play of a clip, the seat fetches its bytes once and keeps them under `skull-clip:{name}` in the browser's string storage. It decodes the bytes into an audio buffer and plays the buffer through a `MediaStream` into a media element whose `src` remains the clip's fixed URL. Later plays in the visit reuse the decoded buffer; after a reload they decode the stored bytes again. No clip body is fetched twice by one seat.

The media element still owns play, pause and the `ended` event, so the existing sound rules keep working and the clip's name stays visible as the element's source.

## Alternatives

- **Rely on `Cache-Control: no-cache` and the static ETag.** Revalidation transfers no body from the binary, but each fresh media element still obtains a cached partial-content response, so a seat appears to receive the clip again. Rejected for the behavior requested in [SKULL-20] and [SKULL-21].
- **Keep a blob URL for the fetched bytes.** It avoids the range GET, but the media element's source is then an opaque object URL rather than the named clip, and the URL has to be rebuilt after a reload anyway. Rejected.
- **Give clips a long freshness lifetime or hashed URLs.** It changes the static asset policy recorded in ADR 0054 and still leaves a media element reading cached bytes on each play. Rejected.
- **`Cache-Control: no-store` on clips.** Every play transfers the whole body, against [SKULL-21]. Rejected.

## Consequences

Each seat stores at most five clips, about a few hundred kilobytes of base64 in the browser's own storage, keyed by clip name and independent of the chamber. A browser that refuses the write simply fetches the clip again on the next visit; playback still works. The decoder runs only once per clip per page load. No op, wire body, server storage or static asset URL changes.
