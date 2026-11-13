import { flushSync, mount } from "svelte";
import Board from "../board/Board.svelte";
import "../board/board.css";
import { noteMeasurer } from "../render/paint";
import { BoardStore } from "../state/board.svelte";
import { installVttHook } from "../testing/vtt-hook";

const chamberPath = location.pathname.match(/^\/c\/[^/]+/)?.[0] ?? location.pathname;
const measuring = document.createElement("canvas").getContext("2d");

if (measuring) {
  const store = new BoardStore(chamberPath, noteMeasurer(measuring));

  mount(Board, { target: document.body, props: { store } });
  flushSync();
  installVttHook(store);
  store.connect();
}
