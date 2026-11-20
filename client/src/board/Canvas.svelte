<script lang="ts">
  import { onMount } from "svelte";
  import { isIdle } from "../render/highlight";
  import { lineStyle } from "../domain/lines";
  import { createImageCache, draw } from "../render/paint";
  import type { StrokeShown } from "../render/paint";
  import { paletteOf } from "../render/palette";
  import { NOTE_FONT_FAMILY } from "../render/style";
  import type { Point } from "../domain/wire";
  import type { BoardStore } from "../state/board.svelte";
  import { createInput } from "./input";
  import type { BoardInput } from "./input";

  let { store }: { store: BoardStore } = $props();

  let canvas: HTMLCanvasElement;
  let input: BoardInput | null = null;
  let paint = (): void => {};

  onMount(() => {
    const context = canvas.getContext("2d");
    if (!context) {
      return;
    }

    let scheduled = false;
    const style = getComputedStyle(canvas);
    const palette = paletteOf((property) => style.getPropertyValue(property));
    const images = createImageCache(`${store.chamberPath}/img`, () => paint());

    paint = () => {
      if (scheduled) {
        return;
      }

      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        const highlights = store.highlights.live(performance.now());
        draw(context, devicePixelRatio, store.view, palette, store.meta.grid_period, store.renderList, store.shown, store.selection, images, store.drawing?.vertices ?? null, store.sizeReadout(), highlights, marqueeCorners(), strokeShown());

        if (!isIdle(highlights)) {
          paint();
        }
      });
    };

    const marqueeCorners = (): [Point, Point] | null => (store.marquee ? [store.marquee.from, store.marquee.to] : null);
    const strokeShown = (): StrokeShown | null => (store.stroke ? { points: store.stroke, color: lineStyle(store.toolStyle()).color } : null);

    input = createInput(store, canvas);
    store.canvas = canvas;

    // The measuring context and this one share the document's fonts. Re-layout once Courier Prime is
    // ready so note measurement and drawing agree on the same, loaded face ([OBJ-9e]).
    let mounted = true;
    if (document.fonts) {
      void document.fonts.load(`14px "${NOTE_FONT_FAMILY}"`).then(
        () => {
          if (mounted) {
            store.refresh();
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
      resized.disconnect();
      canvas.removeEventListener("wheel", wheel);
    };
  });

  $effect(() => {
    void [store.view, store.meta.grid_period, store.renderList, store.shown, store.selection, store.drawing, store.marquee, store.stroke];
    paint();
  });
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
