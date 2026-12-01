// Freeze the threshold river scroll while the tab is hidden. Restoring currentTime on
// return avoids the timeline catch-up jump when the tab becomes visible again.
const tracks = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(".river-track")];
let savedTimes: number[] | null = null;

document.addEventListener("visibilitychange", () => {
  const animations = tracks().flatMap((track) => track.getAnimations());
  if (document.hidden) {
    savedTimes = animations.map((animation) => Number(animation.currentTime ?? 0));
    animations.forEach((animation) => animation.pause());
    return;
  }

  animations.forEach((animation, index) => {
    const saved = savedTimes?.[index];
    if (saved !== undefined) animation.currentTime = saved;
    animation.play();
  });
  savedTimes = null;
});
