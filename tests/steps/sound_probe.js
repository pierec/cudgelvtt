(() => {
  if (window.__soundProbe) return;

  const realPlay = HTMLMediaElement.prototype.play;
  const probe = (window.__soundProbe = { plays: [] });

  HTMLMediaElement.prototype.play = function (...args) {
    const source = this.currentSrc || this.src || "";
    const entry = { src: new URL(source, location.href).pathname, media: this, ended: false, error: false };
    probe.plays.push(entry);

    this.addEventListener("ended", () => { entry.ended = true; }, { once: true });
    this.addEventListener("error", () => { entry.error = true; }, { once: true });

    const result = realPlay.apply(this, args);
    if (result && typeof result.catch === "function") {
      result.catch(() => { entry.error = true; });
    }
    return result;
  };

  probe.snapshot = () => probe.plays.map((entry) => ({
    src: entry.src,
    paused: entry.media.paused,
    ended: entry.ended || entry.media.ended,
    error: entry.error,
    currentTime: entry.media.currentTime,
  }));
})();
