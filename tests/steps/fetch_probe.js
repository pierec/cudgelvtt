(() => {
  if (window.__probe) return;

  const realFetch = window.fetch.bind(window);
  const epoch = () => performance.timeOrigin + performance.now();
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const probe = (window.__probe = {
    requests: [],
    snapshots: 0,
    deliveredSeq: -1,
    gated: false,
    lost: false,
    opDelayMs: 0,
    rejections: [],
    streams: new Set(),
  });

  function classify(url, method) {
    const path = new URL(url, location.href).pathname;
    if (method === "GET" && /\/c\/[^/]+\/events$/.test(path)) return "events";
    if (method === "POST" && /\/c\/[^/]+\/ops$/.test(path)) return "op";
    if (method === "POST" && /\/c\/[^/]+\/img$/.test(path)) return "upload";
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
      if (name === "snapshot") probe.snapshots += 1;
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

    try {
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
      if (kind === "op" && probe.opDelayMs) await sleep(probe.opDelayMs);
      entry.end = epoch();
      return response;
    } catch (error) {
      entry.status = 0;
      entry.end = epoch();
      throw error;
    }
  }

  window.fetch = function (input, init) {
    const url = input instanceof Request ? input.url : String(input);
    const method = ((init && init.method) || (input instanceof Request && input.method) || "GET").toUpperCase();
    const kind = classify(url, method);
    if (kind === "events") return fetchEvents(input, init);
    if (kind) return fetchRecorded(kind, input, init, url, method);
    return realFetch(input, init);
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
    probe.gated = Boolean(holdSnapshot);
  };
  probe.delayOps = (ms) => {
    probe.opDelayMs = ms;
  };
  probe.rejectNextOp = (code) => {
    probe.rejections.push(code);
  };
  probe.drain = () => probe.requests.splice(0, probe.requests.length);
})();
