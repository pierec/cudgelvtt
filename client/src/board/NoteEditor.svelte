<script lang="ts">
  import { worldAnchor } from "../domain/geometry";
  import { worldToScreen } from "../domain/view";
  import { DEFAULT_NOTE_SIZE, FALLBACK_FILL, LINE_HEIGHT_RATIO, NOTE_PADDING, SELECTION_COLOR } from "../render/style";
  import type { BoardStore } from "../state/board.svelte";

  // The note editor, laid over the note it edits through pans, zooms, moves and resizes ([UI-4], [UI-4b]).

  let { store }: { store: BoardStore } = $props();

  const note = $derived.by(() => {
    const object = store.noteEdit?.place === "board" ? store.shown.get(store.noteEdit.id) : undefined;

    return object?.kind === "note" ? object : undefined;
  });

  const placement = $derived.by(() => {
    if (!note) {
      return null;
    }

    const zoom = store.view.zoom;
    const anchor = worldAnchor(note, store.shown);
    const middle = worldToScreen(store.view, anchor.x + note.w / 2, anchor.y + note.h / 2);
    const bounds = store.canvas?.getBoundingClientRect() ?? { left: 0, top: 0 };

    return {
      width: note.w * zoom,
      height: note.h * zoom,
      left: bounds.left + middle.x - (note.w * zoom) / 2,
      top: bounds.top + middle.y - (note.h * zoom) / 2,
      padding: NOTE_PADDING * zoom,
      fontSize: (Number(note.props?.size) || DEFAULT_NOTE_SIZE) * zoom,
      color: note.props?.color || FALLBACK_FILL,
      rotation: Number(note.rot) || 0,
      whiteSpace: note.props?.wrap === false ? "pre" : "pre-wrap",
    };
  });

  function focusAtEnd(box: HTMLTextAreaElement): void {
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      store.finishNote(store.noteEdit);
    }
  }
</script>

{#if store.noteEdit && placement}
  {#key store.noteEdit}
    {@const edit = store.noteEdit}
    <textarea
      class="note-editor"
      aria-label="note text"
      bind:value={store.noteText}
      use:focusAtEnd
      onblur={() => store.finishNote(edit)}
      {onkeydown}
      style:width="{placement.width}px"
      style:height="{placement.height}px"
      style:left="{placement.left}px"
      style:top="{placement.top}px"
      style:padding="{placement.padding}px"
      style:font-size="{placement.fontSize}px"
      style:line-height={LINE_HEIGHT_RATIO}
      style:white-space={placement.whiteSpace}
      style:border-color={SELECTION_COLOR}
      style:background-color={placement.color}
      style:transform="rotate({placement.rotation}deg)"
    ></textarea>
  {/key}
{/if}
