(() => {
  if (window.__probe) return;

  const realFetch = window.fetch.bind(window);
  const epoch = () => performance.timeOrigin + performance.now();
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const probe = (window.__probe = {
    instance: `${epoch()}-${Math.random()}`,
    requests: [],
    snapshots: 0,
    deliveredSeq: -1,
    gated: false,
    lost: false,
    opDelayMs: 0,
    beckonDelayMs: 0,
    beckonAnswers: [],
    rejections: [],
    delayedRejections: [],
    answers: [],
    lostOps: 0,
    lostReplies: 0,
    opsFailing: false,
    lostUploads: 0,
    opsBeforeHold: null,
    heldOps: [],
    uploadsToHold: 0,
    heldUploads: [],
    snapshotTimes: [],
    restoredAt: null,
    streams: new Set(),
    unconfirmedSamples: [],
  });

  const UNCONFIRMED_SAMPLES_KEPT = 5000;

  // Each frame, records what the page shows as unconfirmed whenever it shows anything: the [UI-13] seam's
  // `unconfirmed` and the top bar's unconfirmed chip, so a step can tell whether anything was ever shown.
  function sampleUnconfirmed() {
    try {
      const seam = window.__vtt ? window.__vtt.unconfirmed : undefined;
      const changed = seam && Array.isArray(seam.changed) ? [...seam.changed] : [];
      const deleting = seam && Array.isArray(seam.deleting) ? [...seam.deleting] : [];
      const count = seam && typeof seam.count === "number" ? seam.count : 0;
      const chip = [...document.querySelectorAll('[role="status"]')].find((element) => /unconfirmed/i.test(`${element.getAttribute("aria-label") || ""} ${element.textContent || ""}`));
      if (changed.length || deleting.length || count || chip) {
        probe.unconfirmedSamples.push({ at: epoch(), changed, deleting, count, chip: chip ? chip.textContent.trim() : null });
        if (probe.unconfirmedSamples.length > UNCONFIRMED_SAMPLES_KEPT) probe.unconfirmedSamples.shift();
      }
    } catch (error) {}
    requestAnimationFrame(sampleUnconfirmed);
  }
  requestAnimationFrame(sampleUnconfirmed);

  function classify(url, method) {
    const path = new URL(url, location.href).pathname;
    if (method === "GET" && /\/c\/[^/]+\/events$/.test(path)) return "events";
    if (method === "POST" && /\/c\/[^/]+\/ops$/.test(path)) return "op";
    if (method === "POST" && /\/c\/[^/]+\/img$/.test(path)) return "upload";
    if (method === "POST" && /\/c\/[^/]+\/signals$/.test(path)) return "signal";
    return null;
  }

  function trackDeliveredFrames(state, chunk) {
    state.text += state.decoder.decode(chunk, { stream: true }).replace(/\r\n/g, "\n");
    let end;
    while ((end = state.text.indexOf("\n\n")) >= 0) {
      const frame = state.text.slice(0, end);
      state.text = state.text.slice(end + 2);
      const name = (frame.match(/^event: *(.*)$/m) || [])[1];
      const data = (frame.match(/^data: *(.*)$/m) || [])[1];
      if (!data || (name !== "snapshot" && name !== "op")) continue;
      if (name === "snapshot") {
        probe.snapshots += 1;
        probe.snapshotTimes.push(epoch());
      }
      try {
        const seq = JSON.parse(data).seq;
        if (typeof seq === "number") probe.deliveredSeq = Math.max(probe.deliveredSeq, seq);
      } catch (error) {}
    }
  }

  function gatedBody(response) {
    const reader = response.body.getReader();
    const state = { text: "", decoder: new TextDecoder() };
    const pending = [];
    let controller;
    let ended = false;
    let dead = false;

    const handle = {
      flush() {
        if (probe.gated || dead) return;
        while (pending.length) {
          const chunk = pending.shift();
          trackDeliveredFrames(state, chunk);
          controller.enqueue(chunk);
        }
        if (ended) {
          dead = true;
          probe.streams.delete(handle);
          controller.close();
        }
      },
      drop() {
        if (dead) return;
        dead = true;
        probe.streams.delete(handle);
        controller.error(new TypeError("network error"));
        reader.cancel().catch(() => {});
      },
    };

    async function pump() {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (dead) return;
          if (done) {
            ended = true;
            handle.flush();
            return;
          }
          pending.push(value);
          handle.flush();
        }
      } catch (error) {
        if (!dead) {
          dead = true;
          probe.streams.delete(handle);
          controller.error(error);
        }
      }
    }

    return new ReadableStream({
      start(c) {
        controller = c;
        probe.streams.add(handle);
        pump();
      },
      cancel() {
        dead = true;
        probe.streams.delete(handle);
        return reader.cancel();
      },
    });
  }

  async function fetchEvents(input, init) {
    if (probe.lost) throw new TypeError("Failed to fetch");
    const response = await realFetch(input, init);
    const contentType = response.headers.get("content-type") || "";
    if (!response.ok || !response.body || !contentType.includes("text/event-stream")) return response;
    return new Response(gatedBody(response), {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  }

  async function readBody(input, init) {
    const body = init && init.body !== undefined ? init.body : null;
    if (typeof body === "string") return { body: parseJson(body), bytes: body.length };
    if (body && typeof body.size === "number") return { body: null, bytes: body.size };
    if (input instanceof Request) {
      const text = await input.clone().text();
      return { body: parseJson(text), bytes: text.length };
    }
    return { body: null, bytes: 0 };
  }

  function parseJson(text) {
    try {
      return JSON.parse(text);
    } catch (error) {
      return text;
    }
  }

  async function fetchRecorded(kind, input, init, url, method) {
    const entry = { kind, url, method, body: null, bytes: 0, start: epoch(), end: null, status: null, seq: null, synthetic: false };
    probe.requests.push(entry);
    Object.assign(entry, await readBody(input, init));
    if (kind === "signal" && entry.body && entry.body.type === "beckon") kind = entry.kind = "beckon";

    try {
      if (losesBeforeServer(kind)) {
        entry.synthetic = true;
        throw new TypeError("Failed to fetch");
      }

      if (kind === "op" && probe.answers.length) {
        entry.synthetic = true;
        const { status, body } = probe.answers.shift();
        entry.status = status;
        entry.end = epoch();
        return new Response(body === null ? "" : JSON.stringify(body), { status, headers: body === null ? {} : { "Content-Type": "application/json" } });
      }

      if (kind === "beckon" && probe.beckonAnswers.length) {
        entry.synthetic = true;
        const { status, body } = probe.beckonAnswers.shift();
        entry.status = status;
        entry.end = epoch();
        return new Response(body === null ? "" : JSON.stringify(body), { status, headers: body === null ? {} : { "Content-Type": "application/json" } });
      }

      if (kind === "op" && probe.delayedRejections.length) {
        entry.synthetic = true;
        const { code, ms } = probe.delayedRejections.shift();
        await sleep(ms);
        entry.status = 422;
        entry.end = epoch();
        return new Response(JSON.stringify({ error: code }), { status: 422, headers: { "Content-Type": "application/json" } });
      }

      if (kind === "op" && probe.rejections.length) {
        entry.synthetic = true;
        entry.status = 422;
        entry.end = epoch();
        const error = probe.rejections.shift();
        return new Response(JSON.stringify({ error }), { status: 422, headers: { "Content-Type": "application/json" } });
      }

      const response = await realFetch(input, init);
      const parsed = await response.clone().json().catch(() => null);
      entry.seq = parsed && typeof parsed.seq === "number" ? parsed.seq : null;
      entry.status = response.status;
      if (kind === "op" && probe.lostReplies > 0) {
        probe.lostReplies -= 1;
        entry.replyLost = true;
        throw new TypeError("Failed to fetch");
      }
      if (kind === "op" && probe.opDelayMs) await sleep(probe.opDelayMs);
      if (kind === "beckon" && probe.beckonDelayMs) await sleep(probe.beckonDelayMs);
      entry.end = epoch();
      return response;
    } catch (error) {
      entry.status = 0;
      entry.end = epoch();
      throw error;
    }
  }

  function losesBeforeServer(kind) {
    if (kind === "op" && probe.opsFailing) return true;
    if (kind === "op" && probe.lostOps > 0) {
      probe.lostOps -= 1;
      return true;
    }
    if (kind === "upload" && probe.lostUploads > 0) {
      probe.lostUploads -= 1;
      return true;
    }
    return false;
  }

  // A held request is neither sent nor recorded until it is released, so it stays out of every request count.
  function holds(kind) {
    if (kind === "op" && probe.opsBeforeHold !== null) {
      if (probe.opsBeforeHold > 0) {
        probe.opsBeforeHold -= 1;
        return null;
      }
      return probe.heldOps;
    }
    if (kind === "upload" && probe.uploadsToHold > 0) {
      probe.uploadsToHold -= 1;
      return probe.heldUploads;
    }
    return null;
  }

  window.fetch = function (input, init) {
    const url = input instanceof Request ? input.url : String(input);
    const method = ((init && init.method) || (input instanceof Request && input.method) || "GET").toUpperCase();
    const kind = classify(url, method);
    if (kind === "events") return fetchEvents(input, init);
    if (!kind) return realFetch(input, init);

    const held = holds(kind);
    if (held) return new Promise((release) => held.push(release)).then(() => fetchRecorded(kind, input, init, url, method));
    return fetchRecorded(kind, input, init, url, method);
  };

  probe.pauseEvents = () => {
    probe.gated = true;
  };
  probe.resumeEvents = () => {
    probe.gated = false;
    [...probe.streams].forEach((stream) => stream.flush());
  };
  probe.loseConnection = () => {
    probe.lost = true;
    [...probe.streams].forEach((stream) => stream.drop());
  };
  probe.restoreConnection = (holdSnapshot) => {
    probe.lost = false;
    probe.opsFailing = false;
    probe.gated = Boolean(holdSnapshot);
    probe.restoredAt = epoch();
  };
  probe.delayOps = (ms) => {
    probe.opDelayMs = ms;
  };
  probe.delayBeckons = (ms) => {
    probe.beckonDelayMs = ms;
  };
  probe.answerNextBeckon = (status, body) => {
    probe.beckonAnswers.push({ status, body });
  };
  probe.rejectNextOp = (code) => {
    probe.rejections.push(code);
  };
  probe.rejectNextOpAfter = (code, ms) => {
    probe.delayedRejections.push({ code, ms });
  };
  probe.now = () => epoch();
  probe.loseOps = (n) => {
    probe.lostOps += n;
  };
  probe.loseReplies = (n) => {
    probe.lostReplies += n;
  };
  probe.failOps = () => {
    probe.opsFailing = true;
  };
  probe.answerNextOp = (status, body) => {
    probe.answers.push({ status, body });
  };
  probe.loseUploads = (n) => {
    probe.lostUploads += n;
  };
  probe.holdOpsAfter = (n) => {
    probe.opsBeforeHold = n;
  };
  probe.releaseOps = () => {
    probe.opsBeforeHold = null;
    probe.heldOps.splice(0).forEach((release) => release());
  };
  probe.holdUploads = (n) => {
    probe.uploadsToHold += n;
  };
  probe.releaseUploads = () => {
    probe.uploadsToHold = 0;
    probe.heldUploads.splice(0).forEach((release) => release());
  };
  probe.drain = () => probe.requests.splice(0, probe.requests.length);
})();
