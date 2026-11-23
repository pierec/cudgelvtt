// One clip per applied toggle that shows a notice, picked here so no clip name travels on the wire
// ([SKULL-15], [SKULL-16]). A clip already playing drops later sounds rather than queueing them, and only a real
// `ended` or `error` on that clip frees the next toggle to play ([SKULL-17] to [SKULL-19]).

export const SKULL_CLIPS: readonly string[] = [
  "skull-chatter.mp3",
  "skull-cloth.mp3",
  "skull-thud.mp3",
  "skull-coin.mp3",
  "skull-tinkle.mp3",
];

export interface Clip {
  addEventListener(type: "ended" | "error", listener: () => void): void;
  play(): Promise<void>;
  pause(): void;
}

export type ClipFactory = (name: string) => Clip;

export interface SkullSound {
  readonly playing: boolean;
  play(): void;
  // Silences the clip playing, if any, freeing the next toggle to play.
  stop(): void;
}

export function createSkullSound(factory: ClipFactory, random: () => number = Math.random): SkullSound {
  let current: Clip | null = null;

  const release = () => {
    current = null;
  };

  return {
    get playing() {
      return current !== null;
    },

    play() {
      if (current !== null) {
        return;
      }

      const index = Math.min(SKULL_CLIPS.length - 1, Math.floor(random() * SKULL_CLIPS.length));
      const clip = factory(SKULL_CLIPS[index]!);
      current = clip;
      clip.addEventListener("ended", release);
      clip.addEventListener("error", release);
      void clip.play().catch(release);
    },

    stop() {
      current?.pause();
      release();
    },
  };
}
