# 0074. Decode animated GIFs per seat with WebCodecs

- **Status:** Accepted
- **Date:** 2026-12-07

## Context

The board already accepts GIF uploads and draws their ordinary browser image on its single Canvas2D surface. The earlier native-image experiment did not advance the actual canvas pixels: drawing an `HTMLImageElement` uses its default frame, so paint counts were not evidence of animation.

The decoder experiment did produce changing canvas pixels with explicit WebCodecs `ImageDecoder` decoding. One 100 ms GIF sustained about ten source advances per second, while static, single-frame and off-screen cases rested. Ten GIFs at DPR 2 on one i5-6300U also showed the cost: 10 estimated misses over 400 advances, 34.9 ms p95 lateness and 75.2 ms p95 painted callback cost. DPR is a paint-cost variable, not a device-power proxy.

WebCodecs GIF decoding is not universally available and requires a secure context. Playback also introduces decoder, frame, queue, visibility and cleanup ownership that the previous static cache did not need. Application-owned frame and decoder counts do not measure native decoder or GPU memory.

## Decision

Animate existing multi-frame GIF image objects independently in each seat, without playback ops, signals, server state or persisted state. There is no pause/play control or reduced-motion branch. Other image formats, single-frame GIFs and unsupported deployments keep the ordinary static-image behavior. Within one seat, playback is owned per canonical GIF file, not per object. Duplicate objects share the current frame and finite-run progress, and a duplicate added during a visible run joins that frame.

Start the ordinary static image first. Only its canonical `.gif` file name makes an uploaded image a candidate for explicit decoding; fetch its bytes after that static load, through the normal private immutable cache, and still require `GIF87a` or `GIF89a` magic before constructing an `ImageDecoder`. Other formats cause no explicit decoder fetch. This preserves [API-10i] and avoids the prototype's eager sniff of every image.

Decode GIF frames into `VideoFrame`s and paint their composed pixels through the existing `ImageSource.get` canvas path. During an unfinished visible run, retain at most the current frame, one prefetched next frame and one decoder per canonical GIF file. Redecode loops rather than retaining a full RGBA loop. Schedule from each decoded frame's `duration` plus an application-owned accumulated deadline, never `VideoFrame.timestamp`; durations of at most 10 ms receive a 100 ms floor.

Generalize the existing board ticker to `{ immediate: boolean; nextAt?: number }`. Finite op effects and beckons request immediate RAF continuation, image playback supplies the earliest source-frame deadline, and one timeout wakes the same RAF loop. Advance images before drawing and reconcile live and visible files afterward. There are no per-GIF loops or timers and no competing board loop. Target source cadence, not 60 Hz repaints; independent deadlines can still cause separate full-board paints.

One board-wide FIFO queue allows one decode in flight across the board and at most one queued or in-flight decode per canonical GIF file. Stale work is canceled when the file's last visible object leaves, its last live object is deleted or replaced, or the board is unmounted. Many-GIF cadence is best effort: there is no dirty-rectangle renderer, arbitrary visible-animation cap or numerical performance gate in this change.

A finite continuous on-screen run plays the initial sequence plus `repetitionCount` repeats and rests on its final frame. Leaving the culled view releases an unfinished run only when its last visible object leaves. One duplicate leaving while another remains visible does not interrupt playback. When the file becomes visible again, it starts a fresh full run at frame zero, including a fresh finite repetition allowance; repeated panning of the only visible copy can therefore show early finite frames repeatedly. Finished and failed images retain their final or last decoded frame.

Document visibility is deliberately different. Hiding pauses the current run and its remaining delay; showing resumes that same run without advancing or catching up for hidden time.

If secure-context support, type support, the candidate-byte fetch or first-frame decoding fails, keep the ordinary static image. A later failure silently retains the last decoded frame and shows no notice. Delete, replace and unmount close owned decoders and frames and ignore stale asynchronous completions.

No package dependency, server, op, wire or storage change is introduced.

## Alternatives

- **Native `drawImage(HTMLImageElement)`, repeated `decode()`, `createImageBitmap(HTMLImageElement)` or `VideoFrame(HTMLImageElement)`.** Rejected by the failed native-image experiment and the browser's default-frame behavior.
- **DOM overlays or synchronized server playback.** They would abandon the existing canvas path or add shared playback state for a deliberately per-seat effect.
- **A timer or RAF loop per GIF, or another board loop.** They would compete with the existing effects scheduler and make wake ownership unbounded.
- **A full-loop RGBA cache.** Frame count is not capped; current/next ownership preserves the existing pixel-based upload rationale.
- **The prototype's per-image-only decode bound.** It permits a board-wide burst of simultaneous decoders.
- **An arbitrary visible-animation cap or a hard many-GIF cadence gate.** The cap changes which images animate, while one laptop cannot establish a broad device-performance promise.
- **Retain off-screen decoders or reconstruct bookmarks on return.** Indefinite retention risks native state accumulation; reconstruction adds considerable work. The selected fresh-run rule is simpler and explicitly trades away continuous finite progress across off-screen departures.
- **Independent playback per image object.** It would let duplicates show different frames, but N copies would require N decoders, frame pairs and runs, weakening the approved per-file resource bound for no requested member benefit.
- **Dirty rectangles.** They would be a separate renderer change, not a prerequisite for this contract.
- **A failure notice per file.** It adds unactionable notice noise; ordinary static-image failure is already silent.
- **Wait for universal browser support and exhaustive lifecycle evidence.** That would reject the successful static-fallback slice rather than state its limits.

## Consequences

Animated GIFs work only where the required WebCodecs path exists and decoding succeeds. Plain HTTP on non-trustworthy origins and unsupported browsers remain static; no universal-animation claim is made.

Duplicate objects in one seat are synchronized with each other even though seats remain independent. A duplicate added during a run joins the current frame rather than replaying from frame zero.

The shared queue bounds application decode bursts, not total paint cost or native memory. The ten-GIF measurements remain a limitation rather than a hidden pass. Native decoder/GPU bytes, Firefox and Safari, real OS visibility and unmount behavior, long soak runs and exhaustive malformed/disposal fuzzing remain unproven. The acceptance suite uses Chromium, real canvas pixels, synthetic visibility and focused lifecycle unit tests.

Revisit this decision if browser support changes the fallback trade-off, if native-memory measurements require a board-wide retention budget, or if full-board paint cost requires a different renderer.
