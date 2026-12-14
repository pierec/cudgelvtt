<script lang="ts">
  import { onMount } from "svelte";
  import { createAnimator } from "../render/animation/animator";
  import { beckonGlow } from "../render/beckon";
  import { pulsingMarkerIn } from "../render/layout";
  import { createImageCache, draw } from "../render/paint";
  import type { Overlays, Scene } from "../render/paint";
  import { paletteOf } from "../render/palette";
  import { NOTE_FONT_FAMILY } from "../render/style";
  import { createTicker } from "../render/ticker";
  import type { Chamber } from "../state/chamber.svelte";
  import { animateShownOps, documentVisibility } from "./animations";
  import { createInput } from "./input";
  import type { BoardInput } from "./input";
  import ScaleGlyph from "./ScaleGlyph.svelte";
  import { viewportOf } from "./viewport";
  import type { ViewportSlot } from "./viewport";

  let { chamber, viewport }: { chamber: Chamber; viewport: ViewportSlot } = $props();

  let canvas: HTMLCanvasElement;
  let input: BoardInput | null = null;
  let paint = (): void => {};

  onMount(() => {
    const context = canvas.getContext("2d");
    if (!context) {
      return;
    }

    const style = getComputedStyle(canvas);
    const palette = paletteOf((property) => style.getPropertyValue(property));
    const images = createImageCache(`${chamber.chamberPath}/img`, () => paint());

    const scene = (now: number): Scene => ({ pixelRatio: devicePixelRatio, grid: chamber.interaction.guide, view: chamber.board.view, palette, renderList: chamber.board.renderList, objects: chamber.board.shown, images, unconfirmed: chamber.marks(), now });

    const overlays = (now: number): Overlays => ({ selection: chamber.selection.ids, beckons: beckonGlow(chamber.beckons.lights, now), ...chamber.interaction.overlay });

    const animator = createAnimator();
    const liveImageFiles = (): Set<string> => {
      const files = new Set<string>();
      for (const object of chamber.sync.model.objects.values()) {
        if (object.kind === "image") {
          files.add(object.props.file);
        }
      }
      for (const object of chamber.board.shown.values()) {
        if (object.kind === "image") {
          files.add(object.props.file);
        }
      }
      return files;
    };

    const ticker = createTicker((now) => {
      const { frame, running } = animator.tick(now);
      images.tick(now);
      draw(context, scene(now), overlays(now), frame);
      const nextAt = images.reconcile(now, liveImageFiles());
      return { immediate: running || chamber.beckons.lights.length > 0 || pulsingMarkerIn(chamber.board.renderList), nextAt };
    });

    // A drop-point marker pulses or holds still as the browser's motion preference changes ([UI-99l]).
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
    const motionChanged = (): void => chamber.board.refresh();
    reducedMotion.addEventListener("change", motionChanged);
    const unsubscribe = animator.onStart(ticker.request);
    const stopAnimating = animateShownOps(chamber.board, animator, documentVisibility);
    const stopHidingImages = documentVisibility.onHide(() => images.pause(performance.now()));
    const stopShowingImages = documentVisibility.onShow(() => {
      images.resume();
      paint();
    });
    paint = ticker.request;

    input = createInput(chamber, canvas);
    viewport.current = viewportOf(canvas);

    // The measuring context and this one share the document's fonts. Re-layout once Courier Prime is
    // ready so note measurement and drawing agree on the same, loaded face ([OBJ-9e]).
    let mounted = true;
    if (document.fonts) {
      void document.fonts.load(`14px "${NOTE_FONT_FAMILY}"`).then(
        () => {
          if (mounted) {
            chamber.board.refresh();
            paint();
          }
        },
        () => {},
      );
    }

    const resized = new ResizeObserver(() => {
      canvas.width = Math.round(canvas.clientWidth * devicePixelRatio);
      canvas.height = Math.round(canvas.clientHeight * devicePixelRatio);
      paint();
    });
    resized.observe(canvas);

    const wheel = (event: WheelEvent): void => input?.wheel(event);
    canvas.addEventListener("wheel", wheel, { passive: false });

    return () => {
      mounted = false;
      ticker.stop();
      images.close();
      unsubscribe();
      stopAnimating();
      stopHidingImages();
      stopShowingImages();
      viewport.current = null;
      reducedMotion.removeEventListener("change", motionChanged);
      resized.disconnect();
      canvas.removeEventListener("wheel", wheel);
    };
  });

  $effect(() => {
    void [chamber.board.view, chamber.board.renderList, chamber.board.shown, chamber.selection.ids, chamber.interaction.overlay, chamber.interaction.guide, chamber.beckons.lights, chamber.unconfirmedOps.ops, chamber.imageAdds.count, chamber.imageAdds.ids];
    paint();
  });
  const ruler = $derived(chamber.interaction.ruler());
</script>

<svelte:window
  onkeydown={(event) => input?.keydown(event)}
  onkeyup={(event) => input?.keyup(event)}
  onblur={() => input?.blur()}
  oncopy={(event) => input?.copy(event)}
  onpaste={(event) => input?.paste(event)}
/>

<canvas
  bind:this={canvas}
  tabindex="-1"
  onpointerdown={(event) => input?.pointerdown(event)}
  onpointermove={(event) => input?.pointermove(event)}
  onpointerleave={() => input?.pointerleave()}
  onpointerup={(event) => input?.pointerup(event)}
  onpointercancel={() => input?.abandon()}
  onlostpointercapture={() => input?.abandon()}
  onclick={(event) => input?.click(event)}
  ondblclick={(event) => input?.dblclick(event)}
  ondragover={(event) => input?.dragover(event)}
  ondrop={(event) => input?.drop(event)}
  oncontextmenu={(event) => event.preventDefault()}
></canvas>

{#if ruler}
  <div class="ruler-readout">
    <span class="ruler-distance">{ruler.text}</span>
    {#if ruler.step}<span class="ruler-step"><ScaleGlyph cell={ruler.step.cell} /> = {ruler.step.text}</span>{/if}
  </div>
{/if}
