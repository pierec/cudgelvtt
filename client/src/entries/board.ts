import { flushSync, mount } from "svelte";
import ChamberPage from "../board/ChamberPage.svelte";
import "../board/board.css";
import { globalFetch } from "../domain/sync";
import type { Measure } from "../render/layout";
import { noteMeasurer } from "../render/paint";
import { createChamber } from "../state/chamber.svelte";
import type { ChamberPorts, PageVisibility } from "../state/ports";
import { installVttHook } from "../testing/vtt-hook";

const pageVisibility: PageVisibility = {
  get hidden() {
    return document.hidden;
  },

  onHide(listener) {
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        listener();
      }
    });
  },
};

function browserPorts(measure: Measure): ChamberPorts {
  return {
    measure,
    fetch: globalFetch,
    timer: (run, ms) => void setTimeout(run, ms),
    navigate: (path) => location.assign(path),
    clip: (name) => new Audio(`${import.meta.env.BASE_URL}${name}`),
    visibility: pageVisibility,
  };
}

const chamberPath = location.pathname.match(/^\/c\/[^/]+/)?.[0] ?? location.pathname;
const measuring = document.createElement("canvas").getContext("2d");

if (measuring) {
  const chamber = createChamber(chamberPath, browserPorts(noteMeasurer(measuring)));

  mount(ChamberPage, { target: document.body, props: { chamber } });
  flushSync();
  installVttHook(chamber);
  chamber.connect();
}
