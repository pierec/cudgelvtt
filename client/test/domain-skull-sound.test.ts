import { describe, expect, it } from "vitest";

import { createSkullSound, SKULL_CLIPS } from "../src/domain/skull-sound";
import type { Clip, ClipFactory } from "../src/domain/skull-sound";

class FakeClip implements Clip {
  readonly listeners = new Map<"ended" | "error", Array<() => void>>();
  plays = 0;
  pauses = 0;

  constructor(readonly name: string) {}

  addEventListener(type: "ended" | "error", listener: () => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  play(): Promise<void> {
    this.plays += 1;
    return Promise.resolve();
  }

  pause(): void {
    this.pauses += 1;
  }

  finish(type: "ended" | "error"): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener();
    }
  }
}

function harness(random: () => number = () => 0) {
  const clips: FakeClip[] = [];
  const factory: ClipFactory = (name) => {
    const clip = new FakeClip(name);
    clips.push(clip);
    return clip;
  };
  return { sound: createSkullSound(factory, random), clips };
}

describe("skull sound", () => {
  it("picks a built-in clip at random, including the last one", () => {
    expect(SKULL_CLIPS).toHaveLength(5);

    const first = harness(() => 0);
    first.sound.play();
    expect(first.clips[0]?.name).toBe(SKULL_CLIPS[0]);

    const last = harness(() => 1);
    last.sound.play();
    expect(last.clips[0]?.name).toBe(SKULL_CLIPS.at(-1));
  });

  it("drops a sound while one is playing, without queueing it", () => {
    const { sound, clips } = harness();
    sound.play();
    sound.play();

    expect(clips).toHaveLength(1);
    expect(clips[0]?.plays).toBe(1);
    expect(sound.playing).toBe(true);

    clips[0]!.finish("ended");
    expect(sound.playing).toBe(false);
    expect(clips).toHaveLength(1);
  });

  it("plays again after a clip ends", () => {
    const { sound, clips } = harness();
    sound.play();
    clips[0]!.finish("ended");
    sound.play();

    expect(clips).toHaveLength(2);
    expect(clips[1]?.plays).toBe(1);
  });

  it("plays again after a clip fails", () => {
    const { sound, clips } = harness();
    sound.play();
    clips[0]!.finish("error");
    sound.play();

    expect(clips).toHaveLength(2);
    expect(sound.playing).toBe(true);
  });

  it("pauses the clip playing when stopped, freeing the next toggle to play", () => {
    const { sound, clips } = harness();
    sound.play();

    sound.stop();
    sound.play();

    expect(clips[0]?.pauses).toBe(1);
    expect(clips).toHaveLength(2);
  });

  it("pauses nothing when stopped with no clip playing", () => {
    const { sound, clips } = harness();

    sound.stop();

    expect(sound.playing).toBe(false);
    expect(clips).toEqual([]);
  });

  it("plays again after playback is refused", async () => {
    const clips: FakeClip[] = [];
    const factory: ClipFactory = (name) => {
      const clip = new FakeClip(name);
      clip.play = () => Promise.reject(new Error("autoplay blocked"));
      clips.push(clip);
      return clip;
    };
    const sound = createSkullSound(factory);

    sound.play();
    await Promise.resolve();
    sound.play();

    expect(clips).toHaveLength(2);
  });
});
