// The beckon targets lit on this seat's board, each for as long as a playful notice shows ([BECKON-9], [BECKON-9b],
// [BECKON-12], [BECKON-12b]), and this seat's part in beckoning: sending its own and following a received one. A light
// is no part of the board model and leaves no undo step ([BECKON-7]).

import { beckonSubject, centreViewOn, litTarget, ownBeckonText } from "../domain/beckon";
import type { BeckonNotice } from "../domain/beckon";
import type { Objects } from "../domain/geometry";
import { ownName } from "../domain/model";
import type { PlayfulNotice } from "../domain/skull-notices";
import type { BeckonTarget } from "../domain/wire";
import type { Board } from "./board.svelte";
import { NOTICE_MS } from "./notices.svelte";
import type { Notices } from "./notices.svelte";
import type { Clock, Timer } from "./ports";
import type { Sync } from "./sync.svelte";

export interface BeckonsPieces {
  sync: Pick<Sync, "model" | "beckon">;
  board: Pick<Board, "shown" | "changeView">;
  playful: Pick<Notices<PlayfulNotice>, "add" | "dismiss">;
  timer: Timer;
  clock: Clock;
}

// `target` is what this board lights; `since` is when, on the clock, so that each light pulses on its own phase.
export interface BeckonLight {
  name: string;
  target: BeckonTarget;
  own: boolean;
  since: number;
}

export class Beckons {
  lights = $state.raw<BeckonLight[]>([]);

  private readonly sync: BeckonsPieces["sync"];
  private readonly board: BeckonsPieces["board"];
  private readonly playful: BeckonsPieces["playful"];
  private readonly timer: Timer;
  private readonly clock: Clock;
  private readonly expiries = new Set<() => void>();

  constructor({ sync, board, playful, timer, clock }: BeckonsPieces) {
    this.sync = sync;
    this.board = board;
    this.playful = playful;
    this.timer = timer;
    this.clock = clock;
  }

  // Lights the target at once, and confirms the beckon once the server accepts it ([BECKON-9b], [BECKON-9c]).
  send(target: BeckonTarget): void {
    const name = ownName(this.sync.model);
    const text = ownBeckonText(beckonSubject(target, this.board.shown));

    this.light(name, target, true, this.board.shown);
    void this.sync.beckon(target).then((accepted) => {
      if (accepted) {
        this.playful.add({ status: "beckon", name, text, own: true, target });
      }
    });
  }

  // Pans a canvas `width` by `height` to a received beckon's sent box at the same zoom, and dismisses its notice
  // alone ([BECKON-11], [BECKON-11b]).
  follow(notice: BeckonNotice, width: number, height: number): void {
    if (notice.own) {
      return;
    }

    this.board.changeView((view) => centreViewOn(view, notice.target, width, height));
    this.playful.dismiss(notice);
  }

  light(name: string, target: BeckonTarget, own: boolean, objects: Objects): void {
    const light: BeckonLight = { name, target: litTarget(target, objects), own, since: this.clock() };
    this.lights = [...this.lights, light];

    const cancel = this.timer(() => {
      this.expiries.delete(cancel);
      this.lights = this.lights.filter((lit) => lit !== light);
    }, NOTICE_MS);
    this.expiries.add(cancel);
  }

  // Cancels every expiry still to come; the lights shown stay as they are.
  dispose(): void {
    for (const cancel of this.expiries) {
      cancel();
    }

    this.expiries.clear();
  }
}
