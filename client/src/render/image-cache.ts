// Static images use the ordinary browser image path. Animated GIFs use WebCodecs explicitly and retain only the frame
// being drawn and one prefetched frame; the board ticker owns their clock.

const MIN_FRAME_MS = 100;
const GIF_SUFFIX = ".gif";

interface VideoFrameLike {
  duration: number | null;
  close(): void;
}

interface ImageTrack {
  frameCount: number;
  repetitionCount: number;
}

interface Decoder {
  tracks: { ready: Promise<void>; selectedTrack: ImageTrack | null };
  decode(options: { frameIndex: number }): Promise<{ image: VideoFrameLike }>;
  close(): void;
}

interface DecoderClass {
  new (options: { data: BufferSource; type: string }): Decoder;
  isTypeSupported(type: string): Promise<boolean>;
}

export interface ImageEnvironment {
  secure: boolean;
  fetch(url: string, signal?: AbortSignal): Promise<Response>;
  image(): HTMLImageElement;
  decoder?: DecoderClass;
}

interface DecodedFrame {
  image: VideoFrameLike;
  position: number;
  duration: number;
}

type PlaybackState = "idle" | "fetching" | "ready" | "playing" | "finished" | "failed-after-first" | "static";

interface Entry {
  file: string;
  fallback: HTMLImageElement | undefined;
  fallbackReady: boolean;
  staticLoaded: boolean;
  decoder: Decoder | undefined;
  current: DecodedFrame | undefined;
  next: DecodedFrame | undefined;
  frameCount: number;
  totalFrames: number;
  bytes: Uint8Array | undefined;
  state: PlaybackState;
  decoding: boolean;
  queued: boolean;
  disposed: boolean;
  controller: AbortController | undefined;
  seen: boolean;
  visible: boolean;
  live: boolean;
  active: boolean;
  clockNow: number;
  dueAt: number | undefined;
  remaining: number;
}

export interface ImageSource {
  /**
   * Marks the file as seen for this paint. Reconcile treats files not seen
   * during the paint as not visible.
   */
  get(file: string): CanvasImageSource | undefined;
}

export interface ImageCache extends ImageSource {
  tick(now: number): void;
  reconcile(now: number, liveFiles: ReadonlySet<string>): number | undefined;
  pause(now: number): void;
  resume(): void;
  close(): void;
}

function browserEnvironment(): ImageEnvironment {
  const decoder = (globalThis as unknown as { ImageDecoder?: DecoderClass }).ImageDecoder;

  return {
    secure: globalThis.isSecureContext,
    fetch: (url, signal) => fetch(url, { signal }),
    image: () => new Image(),
    decoder,
  };
}

function isGifName(file: string): boolean {
  return file.toLowerCase().endsWith(GIF_SUFFIX);
}

function isGifBytes(bytes: Uint8Array): boolean {
  const signature = String.fromCharCode(...bytes.subarray(0, 6));
  return signature === "GIF87a" || signature === "GIF89a";
}

function frameDuration(frame: VideoFrameLike): number {
  const duration = (frame.duration ?? 0) / 1000;
  return Number.isFinite(duration) && duration > 10 ? duration : MIN_FRAME_MS;
}

function closeFrame(frame: DecodedFrame | undefined): void {
  frame?.image.close();
}

function totalFrames(track: ImageTrack): number {
  if (track.repetitionCount === Infinity) {
    return Infinity;
  }

  return track.frameCount * (Math.max(0, Math.floor(track.repetitionCount)) + 1);
}

export function createImageCache(directory: string, onLoad: () => void, environment?: ImageEnvironment): ImageCache {
  const env = environment ?? browserEnvironment();
  const loaded = new Map<string, Entry>();
  const queue: Entry[] = [];
  let decodingEntry: Entry | undefined;
  let support: Promise<boolean> | undefined;
  let awake = true;
  let closed = false;

  const notify = (): void => {
    onLoad();
  };

  const closeDecoder = (entry: Entry): void => {
    entry.decoder?.close();
    entry.decoder = undefined;
  };

  const abortFetch = (entry: Entry): void => {
    entry.controller?.abort();
    entry.controller = undefined;
  };

  const dequeue = (entry: Entry): void => {
    if (!entry.queued) {
      return;
    }

    const index = queue.indexOf(entry);
    if (index >= 0) {
      queue.splice(index, 1);
    }
    entry.queued = false;
  };

  const releasePlayback = (entry: Entry): void => {
    dequeue(entry);
    abortFetch(entry);
    closeDecoder(entry);
    closeFrame(entry.current);
    closeFrame(entry.next);
    entry.current = undefined;
    entry.next = undefined;
    entry.frameCount = 0;
    entry.totalFrames = 0;
    entry.bytes = undefined;
    entry.dueAt = undefined;
    entry.remaining = 0;
    entry.active = false;
    entry.state = "idle";
  };

  const dispose = (entry: Entry): void => {
    entry.disposed = true;
    releasePlayback(entry);
    if (entry.fallback) {
      entry.fallback.onload = null;
      entry.fallback.src = "";
      entry.fallback = undefined;
    }
  };

  const finished = (entry: Entry): boolean => entry.current !== undefined && entry.current.position + 1 >= entry.totalFrames;

  const keepTerminalFrame = (entry: Entry): boolean => entry.state === "finished" || entry.state === "failed-after-first";

  const isUnfinishedPlayback = (entry: Entry): boolean =>
    entry.state === "playing" && entry.current !== undefined && !finished(entry);

  const ensureDeadline = (entry: Entry, now: number): number => {
    entry.dueAt ??= now + entry.remaining;
    return entry.dueAt;
  };

  const rememberRemaining = (entry: Entry, now: number): void => {
    if (entry.dueAt !== undefined) {
      entry.remaining = Math.max(0, entry.dueAt - now);
    }
  };

  const freezeFrame = (entry: Entry): void => {
    entry.active = false;
    entry.dueAt = undefined;
  };

  const finishRun = (entry: Entry): void => {
    closeDecoder(entry);
    entry.bytes = undefined;
    entry.state = "finished";
    freezeFrame(entry);
  };

  const syncClock = (entry: Entry, now: number): void => {
    entry.clockNow = now;
    entry.active = awake && entry.visible && entry.live && entry.state === "playing" && !finished(entry);
  };

  const beginReconcile = (entry: Entry, liveFiles: ReadonlySet<string>, now: number): void => {
    entry.visible = entry.seen;
    entry.live = liveFiles.has(entry.file) || entry.visible;
    entry.seen = false;
    entry.clockNow = now;
  };

  const hideEntry = (entry: Entry): void => {
    if (keepTerminalFrame(entry)) {
      freezeFrame(entry);
    } else if (entry.state !== "static" && entry.state !== "idle") {
      // Unfinished GIF run/startup leaves culled view: stop and release all playback state.
      releasePlayback(entry);
    }
    entry.active = false;
  };

  const nextWakeAt = (entry: Entry, now: number): number | undefined => {
    if (!entry.active || !isUnfinishedPlayback(entry) || entry.dueAt === undefined) {
      return undefined;
    }
    // Wake at the deadline when the next frame is ready, or when it is still in the future. An overdue
    // frame without a decoded next waits for decode completion to notify instead of spinning.
    if (entry.next || entry.dueAt > now) {
      return entry.dueAt;
    }
    return undefined;
  };

  const cancelIfStale = (entry: Entry): boolean => {
    if (entry.disposed || !entry.live) {
      return true;
    }

    // Unfinished visible-run work is stale when no longer visible.
    if (!entry.visible && !keepTerminalFrame(entry)) {
      return true;
    }

    return false;
  };

  const pump = (): void => {
    if (decodingEntry || closed) {
      return;
    }

    while (queue.length > 0) {
      const entry = queue.shift();
      if (!entry) {
        return;
      }
      entry.queued = false;
      if (cancelIfStale(entry) || !entry.decoder) {
        continue;
      }
      if (entry.state !== "ready" && !(entry.state === "playing" && entry.current && !entry.next && !finished(entry))) {
        continue;
      }

      decodingEntry = entry;
      entry.decoding = true;
      void runDecode(entry).finally(() => {
        if (decodingEntry === entry) {
          decodingEntry = undefined;
        }
        entry.decoding = false;
        pump();
      });
      return;
    }
  };

  const enqueueDecode = (entry: Entry): void => {
    if (closed || entry.disposed || entry.decoding || entry.queued || !entry.decoder) {
      return;
    }
    if (cancelIfStale(entry)) {
      return;
    }

    entry.queued = true;
    queue.push(entry);
    pump();
  };

  const failBeforeFirst = (entry: Entry): void => {
    if (entry.current || keepTerminalFrame(entry) || entry.disposed) {
      return;
    }

    dequeue(entry);
    abortFetch(entry);
    closeDecoder(entry);
    closeFrame(entry.next);
    entry.next = undefined;
    entry.bytes = undefined;
    entry.state = "static";
    entry.active = false;
    entry.dueAt = undefined;
    entry.remaining = 0;
  };

  const failAfterFirst = (entry: Entry): void => {
    dequeue(entry);
    abortFetch(entry);
    closeDecoder(entry);
    closeFrame(entry.next);
    entry.next = undefined;
    entry.bytes = undefined;
    entry.state = "failed-after-first";
    entry.active = false;
    entry.dueAt = undefined;
    entry.remaining = 0;
  };

  const ensureNextDecoded = (entry: Entry): void => {
    if (!isUnfinishedPlayback(entry) || entry.next || !entry.decoder) {
      if (finished(entry)) {
        finishRun(entry);
      }
      return;
    }

    enqueueDecode(entry);
  };

  const advanceFrame = (entry: Entry, next: DecodedFrame, base: number): void => {
    const previous = entry.current;
    entry.current = next;
    entry.next = undefined;
    closeFrame(previous);
    entry.remaining = next.duration;
    entry.dueAt = base + next.duration;
    ensureNextDecoded(entry);
  };

  const runDecode = async (entry: Entry): Promise<void> => {
    const decoder = entry.decoder;
    if (!decoder || cancelIfStale(entry)) {
      return;
    }

    try {
      if (!entry.current) {
        const { image } = await decoder.decode({ frameIndex: 0 });
        if (entry.decoder !== decoder || cancelIfStale(entry)) {
          image.close();
          return;
        }

        const track = decoder.tracks.selectedTrack;
        if (!track || track.frameCount < 1) {
          image.close();
          failBeforeFirst(entry);
          return;
        }

        if (track.frameCount === 1) {
          image.close();
          // Single-frame GIF stays on ordinary static-image path and requests no playback wake.
          dequeue(entry);
          abortFetch(entry);
          closeDecoder(entry);
          entry.bytes = undefined;
          entry.state = "static";
          entry.active = false;
          entry.dueAt = undefined;
          entry.remaining = 0;
          notify();
          return;
        }

        entry.frameCount = track.frameCount;
        entry.totalFrames = totalFrames(track);
        entry.current = { image, position: 0, duration: frameDuration(image) };
        entry.remaining = entry.current.duration;
        entry.state = "playing";
        entry.active = awake && entry.visible && entry.live;
        entry.dueAt = undefined;
        // A decoded frame becomes the source; keep fallback for fallback cases only. No need to drop it, but
        // keeping it is harmless. Drop the bytes once decoding is underway.
        entry.bytes = undefined;
        notify();
        if (entry.active && !finished(entry)) {
          ensureNextDecoded(entry);
        } else if (finished(entry)) {
          closeDecoder(entry);
          entry.state = "finished";
          entry.active = false;
        }
        return;
      }

      // Prefetch next frame.
      if (entry.next || finished(entry)) {
        return;
      }

      const position = entry.current.position + 1;
      const { image } = await decoder.decode({ frameIndex: position % entry.frameCount });
      if (entry.decoder !== decoder || entry.disposed || !entry.live) {
        image.close();
        return;
      }

      // If it became invisible while decoding (and unfinished), discard stale decoded work.
      if (!entry.visible && !keepTerminalFrame(entry)) {
        image.close();
        releasePlayback(entry);
        return;
      }

      if (entry.next || !entry.current) {
        image.close();
        return;
      }

      entry.next = { image, position, duration: frameDuration(image) };
      // If this decode finished while paused/hidden, don't request an immediate paint unless due.
      if (entry.active && entry.dueAt !== undefined && entry.clockNow >= entry.dueAt) {
        notify();
      } else if (entry.active && entry.dueAt === undefined) {
        notify();
      }
    } catch {
      if (entry.disposed || !entry.live) {
        return;
      }
      const state = entry.state as PlaybackState;
      if (state === "idle" || state === "static" || state === "finished") {
        return;
      }
      if (!entry.visible && !keepTerminalFrame(entry)) {
        if (!entry.current) {
          releasePlayback(entry);
        }
        return;
      }
      if (entry.current) {
        failAfterFirst(entry);
      } else {
        failBeforeFirst(entry);
      }
    }
  };

  const startPlayback = async (entry: Entry): Promise<void> => {
    if (entry.disposed || !entry.live || !entry.visible || entry.state !== "idle") {
      return;
    }
    if (!isGifName(entry.file)) {
      entry.state = "static";
      return;
    }
    if (!entry.staticLoaded) {
      return;
    }
    if (!env.secure || !env.decoder) {
      entry.state = "static";
      return;
    }

    entry.state = "fetching";
    entry.controller = new AbortController();

    try {
      support ??= env.decoder.isTypeSupported("image/gif").catch(() => false);
      const supported = await support;
      if (entry.disposed || !entry.live || !entry.visible || entry.state !== "fetching") {
        return;
      }
      if (!supported) {
        failBeforeFirst(entry);
        entry.state = "static";
        return;
      }

      const response = await env.fetch(`${directory}/${entry.file}`, entry.controller.signal);
      if (entry.disposed || !entry.live || !entry.visible || entry.state !== "fetching") {
        return;
      }
      if (!response.ok) {
        failBeforeFirst(entry);
        entry.state = "static";
        return;
      }

      const bytes = new Uint8Array(await response.arrayBuffer());
      if (entry.disposed || !entry.live || !entry.visible || entry.state !== "fetching") {
        return;
      }
      if (!isGifBytes(bytes)) {
        failBeforeFirst(entry);
        entry.state = "static";
        return;
      }

      const decoder = new env.decoder({ data: bytes, type: "image/gif" });
      entry.decoder = decoder;
      entry.bytes = bytes;
      await decoder.tracks.ready;
      if (entry.decoder !== decoder || entry.disposed || !entry.live || !entry.visible || entry.state !== "fetching") {
        if (entry.decoder === decoder) {
          closeDecoder(entry);
        } else {
          decoder.close();
        }
        if (!entry.disposed && entry.live && !entry.visible && !entry.current) {
          releasePlayback(entry);
        }
        return;
      }

      const track = decoder.tracks.selectedTrack;
      if (!track || track.frameCount < 1) {
        failBeforeFirst(entry);
        entry.state = "static";
        return;
      }
      if (track.frameCount === 1) {
        // single-frame GIF stays on ordinary static-image path
        closeDecoder(entry);
        entry.bytes = undefined;
        entry.state = "static";
        return;
      }

      entry.state = "ready";
      enqueueDecode(entry);
    } catch {
      if (entry.disposed || !entry.live) {
        return;
      }
      const state = entry.state as PlaybackState;
      if (state === "idle" || state === "static" || state === "finished") {
        return;
      }
      if (!entry.visible && !entry.current) {
        releasePlayback(entry);
        return;
      }
      // Fetch/decode setup failure before first frame: keep static image.
      if (!entry.current) {
        failBeforeFirst(entry);
      } else {
        failAfterFirst(entry);
      }
    }
  };

  const maybeStartPlayback = (entry: Entry): void => {
    if (closed || entry.disposed || !entry.live || !entry.visible) {
      return;
    }
    if (entry.state !== "idle") {
      return;
    }
    if (keepTerminalFrame(entry)) {
      return;
    }
    if (!entry.staticLoaded || !isGifName(entry.file)) {
      return;
    }

    void startPlayback(entry);
  };

  const add = (file: string): Entry => {
    const image = env.image();
    const entry: Entry = {
      file,
      fallback: image,
      fallbackReady: false,
      staticLoaded: false,
      decoder: undefined,
      current: undefined,
      next: undefined,
      frameCount: 0,
      totalFrames: 0,
      bytes: undefined,
      state: "idle",
      decoding: false,
      queued: false,
      disposed: false,
      controller: undefined,
      seen: false,
      visible: false,
      live: false,
      active: false,
      clockNow: 0,
      dueAt: undefined,
      remaining: 0,
    };
    loaded.set(file, entry);

    image.onload = () => {
      if (entry.disposed) {
        return;
      }
      entry.fallbackReady = true;
      entry.staticLoaded = true;
      if (!isGifName(entry.file)) {
        entry.state = "static";
      }
      notify();
      // Byte fetch starts only after ordinary static image has loaded.
      maybeStartPlayback(entry);
    };
    image.src = `${directory}/${file}`;
    return entry;
  };

  return {
    get(file) {
      if (closed) {
        return undefined;
      }

      const entry = loaded.get(file) ?? add(file);
      entry.seen = true;
      // Return decoded current frame when present, otherwise the ordinary static image once loaded.
      if (entry.current) {
        return entry.current.image as unknown as CanvasImageSource;
      }
      return entry.fallbackReady ? (entry.fallback as unknown as CanvasImageSource) : undefined;
    },

    tick(now) {
      for (const entry of loaded.values()) {
        syncClock(entry, now);
        if (!entry.active || !entry.current) {
          continue;
        }

        const dueAt = ensureDeadline(entry, now);
        if (entry.next && now >= dueAt) {
          // A paint stall at least one outgoing frame long drops the accumulated deadline;
          // smaller lateness still advances from the deadline.
          const base = now - dueAt >= entry.current.duration ? now : dueAt;
          advanceFrame(entry, entry.next, base);
        }
      }
    },

    reconcile(now, liveFiles) {
      for (const [file, entry] of loaded) {
        beginReconcile(entry, liveFiles, now);

        if (!entry.live) {
          dispose(entry);
          loaded.delete(file);
          continue;
        }

        if (!entry.visible) {
          hideEntry(entry);
          continue;
        }

        // Visible and live.
        if (keepTerminalFrame(entry)) {
          freezeFrame(entry);
          continue;
        }

        if (entry.state === "static") {
          entry.active = false;
          continue;
        }

        if (entry.state === "idle") {
          // Became visible again (or first visible). Start fresh run at frame zero.
          maybeStartPlayback(entry);
          entry.active = false;
          continue;
        }

        if (isUnfinishedPlayback(entry)) {
          entry.active = awake;
          if (entry.active) {
            ensureDeadline(entry, now);
            rememberRemaining(entry, now);
            ensureNextDecoded(entry);
          } else {
            // Paused: keep the remaining delay.
            rememberRemaining(entry, now);
          }
          continue;
        }

        if (entry.state === "playing" && finished(entry)) {
          finishRun(entry);
          continue;
        }

        entry.active = false;
      }

      let nextAt: number | undefined;
      for (const entry of loaded.values()) {
        const due = nextWakeAt(entry, now);
        if (due !== undefined) {
          nextAt = Math.min(nextAt ?? Infinity, due);
        }
      }

      return nextAt;
    },

    pause(now) {
      awake = false;
      for (const entry of loaded.values()) {
        if (isUnfinishedPlayback(entry)) {
          rememberRemaining(entry, now);
          entry.dueAt = undefined;
        }
        entry.active = false;
      }
    },

    resume() {
      awake = true;
      // actual dueAt is rescheduled on next reconcile/tick using remaining.
    },

    close() {
      closed = true;
      for (const entry of queue.splice(0, queue.length)) {
        entry.queued = false;
      }
      decodingEntry = undefined;
      for (const entry of loaded.values()) {
        dispose(entry);
      }
      loaded.clear();
    },
  };
}
