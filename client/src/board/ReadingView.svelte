<script lang="ts">
  import { weightRuns } from "../render/note-text";
  import type { NoteLine } from "../render/note-text";
  import { LINE_HEIGHT_RATIO } from "../render/style";
  import type { BoardStore } from "../state/board.svelte";

  // The reading view ([UI-40] to [UI-40g]): a panel beside the board drawing one note's whole text as the board does,
  // at the note's own size whatever the zoom, where a double click edits the note's source text.

  let { store }: { store: BoardStore } = $props();

  const RULE_WIDTH_RATIO = 0.08;

  const view = $derived(store.readingView());

  function measureWidth(body: HTMLElement): { destroy(): void } {
    const observer = new ResizeObserver(() => {
      const padding = getComputedStyle(body);
      store.readingWidth = Math.max(0, body.clientWidth - parseFloat(padding.paddingLeft) - parseFloat(padding.paddingRight));
    });
    observer.observe(body);

    return { destroy: () => observer.disconnect() };
  }

  function focusAtEnd(box: HTMLTextAreaElement): void {
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  }

  function lineSize(line: NoteLine): number {
    return line.height / LINE_HEIGHT_RATIO;
  }

  function editorKeydown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      store.finishReadingEdit();
    }
  }

  // Esc closes the view, unless something else took it: ending an edit, or a field or dialog keeping its own keys.
  function windowKeydown(event: KeyboardEvent): void {
    if (event.key !== "Escape" || !view || event.defaultPrevented || document.querySelector("dialog:modal")) {
      return;
    }

    if (!(event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]"))) {
      store.closeReadingView();
    }
  }
</script>

<svelte:window onkeydown={windowKeydown} />

{#if view}
  <section id="reading-view" aria-label="reading view" style:background-color={view.color}>
    <header>
      <button type="button" data-part="close" onclick={() => store.closeReadingView()}>close</button>
    </header>
    <div class="reading-body" use:measureWidth>
      {#if view.editing}
        <textarea
          aria-label="note text"
          bind:value={store.noteText}
          use:focusAtEnd
          onblur={() => store.finishReadingEdit()}
          onkeydown={editorKeydown}
          style:font-size="{view.size}px"
          style:line-height={LINE_HEIGHT_RATIO}
          style:white-space={view.wrap ? "pre-wrap" : "pre"}
        ></textarea>
      {:else}
        <article ondblclick={() => store.openNote(view.id, "reader")}>
          {#each view.lines as line, index (index)}
            <div class="reading-line" style:height="{line.height}px" style:width="{line.width}px">
              {#if line.rule}
                <hr style:border-top-width="{view.size * RULE_WIDTH_RATIO}px" />
              {:else}
                {#each weightRuns(line, line.heading ? view.headingAdvance : view.advance) as run, at (at)}
                  <span style:left="{run.x}px" style:font-size="{lineSize(line)}px" class:bold={run.bold || line.heading}>{run.text}</span>
                {/each}
              {/if}
            </div>
          {/each}
        </article>
      {/if}
    </div>
  </section>
{/if}
