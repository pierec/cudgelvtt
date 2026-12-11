import { flushSync, mount } from "svelte";
import ChamberPage from "../board/ChamberPage.svelte";
import "../board/board.css";
import { readImageSize } from "../domain/image-header";
import { globalFetch } from "../domain/sync";
import type { TextMeasure } from "../render/layout";
import { noteMeasurer } from "../render/paint";
import { createChamber } from "../state/chamber.svelte";
import type { ChamberPorts, Storage } from "../state/ports";
import { installVttHook } from "../testing/vtt-hook";

const browserStorage: Storage = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },

  set(key, value) {
    try {
      localStorage.setItem(key, value);

      return true;
    } catch {
      return false;
    }
  },
};

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

function browserPorts(textMeasure: TextMeasure): ChamberPorts {
  return {
    textMeasure,
    fetch: globalFetch,
    timer: (run, ms) => {
      const timeout = setTimeout(run, ms);

      return () => clearTimeout(timeout);
    },
    clock: () => performance.now(),
    navigate: (path) => location.assign(path),
    imageSize: readImageSize,
    motion: () => !reducedMotion.matches,
    clip: (name) => new Audio(`${import.meta.env.BASE_URL}${name}`),
    storage: browserStorage,
  };
}

const chamberPath = location.pathname.match(/^\/c\/[^/]+/)?.[0] ?? location.pathname;
const measuring = document.createElement("canvas").getContext("2d");

if (measuring) {
  const chamber = createChamber(chamberPath, browserPorts(noteMeasurer(measuring)));

  mount(ChamberPage, { target: document.body, props: { chamber } });
  flushSync();
  installVttHook(chamber);
  chamber.sync.connect();
}
