<script lang="ts">
  import { worldAnchor } from "../domain/geometry";
  import { worldToScreen } from "../domain/view";
  import { DEFAULT_NOTE_SIZE, FALLBACK_FILL, LINE_HEIGHT_RATIO } from "../render/style";
  import type { BoardStore } from "../state/board.svelte";
  import { keepsKeyboard, keepsLabelKeyboard, typedValue } from "./fields";

  // The note's page is a parchment slip beside its drawn note. Its size comes from the viewport, not the note's
  // box or the board zoom; the board keeps drawing the note while this page holds the source text ([UI-46]).

  let { store }: { store: BoardStore } = $props();

  const WIDTH = 560;
  const HEIGHT = 510;
  const GAP = 16;
  const TOP = 88;
  const DROP = 20;

  let viewportWidth = $state(1280);
  let viewportHeight = $state(800);
  let pageElement = $state<HTMLElement | null>(null);
  let field = $state<HTMLTextAreaElement | null>(null);

  const note = $derived.by(() => {
    const id = store.noteEdit?.id;
    const object = id ? store.shown.get(id) : undefined;

    return object?.kind === "note" ? object : undefined;
  });

  const placement = $derived.by(() => {
    if (!note) {
      return null;
    }

    const anchor = worldAnchor(note, store.shown);
    const corner = worldToScreen(store.view, anchor.x, anchor.y);
    const bounds = store.canvas?.getBoundingClientRect() ?? { left: 0, top: 0 };
    const width = Math.min(WIDTH, viewportWidth - 2 * GAP);
    const height = Math.min(HEIGHT, viewportHeight - TOP - GAP);
    const clamp = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), Math.max(low, high));

    return {
      left: clamp(bounds.left + corner.x + GAP, GAP, viewportWidth - width - GAP),
      top: clamp(bounds.top + corner.y + DROP, TOP, viewportHeight - height - GAP),
      width,
      height,
      fontSize: Math.max(14, Number(note.props?.size) || DEFAULT_NOTE_SIZE),
      color: note.props?.color || FALLBACK_FILL,
    };
  });

  function placeCaret(box: HTMLTextAreaElement, caret?: number): void {
    const at = Math.min(Math.max(caret ?? box.value.length, 0), box.value.length);

    box.focus();
    box.setSelectionRange(at, at);
  }

  // A request from a double-click, Enter or a placed note focuses the field once its page is on screen.
  $effect(() => {
    const edit = store.noteEdit;
    if (edit && edit.id === store.noteFocus && edit.id === note?.id && field) {
      store.noteFocus = null;
      placeCaret(field, edit.caret);
    }
  });

  function noteBlurred(event: FocusEvent & { currentTarget: HTMLTextAreaElement }): void {
    const next = event.relatedTarget;
    if (next instanceof Node && pageElement?.contains(next)) {
      return;
    }

    store.finishNote();
  }

  function noteKeydown(event: KeyboardEvent & { currentTarget: HTMLTextAreaElement }): void {
    if (event.key === "Escape") {
      event.preventDefault();
      store.finishNote();
      event.currentTarget.blur();
      store.canvas?.focus();
    }
  }

  function commitWrap(wrap: boolean): void {
    if (note && wrap !== note.props.wrap) {
      store.commitProps(note.id, { wrap });
    }
  }

  // Label activation applies wrap without moving the keyboard out of the field being edited ([UI-46n]).
  function wrapFromLabel(): void {
    if (!note) {
      return;
    }

    const editing = store.noteEdit?.id === note.id;

    commitWrap(note.props.wrap === false);

    if (editing && field && document.activeElement !== field) {
      field.focus();
    }
  }

  function closePage(): void {
    store.finishNote();
    store.canvas?.focus();
  }
</script>

<svelte:window bind:innerWidth={viewportWidth} bind:innerHeight={viewportHeight} />

{#if note && placement}
  <section
    bind:this={pageElement}
    class="note-page"
    aria-label="note page"
    style:left="{placement.left}px"
    style:top="{placement.top}px"
    style:width="{placement.width}px"
    style:height="{placement.height}px"
    style:background-color={placement.color}
  >
    <header class="note-page-header" use:keepsKeyboard>
      <span class="note-page-spacer"></span>
      <label class="note-page-wrap" use:keepsLabelKeyboard={wrapFromLabel}>
        <input
          data-part="wrap"
          type="checkbox"
          aria-label="wrap"
          checked={note.props.wrap !== false}
          use:keepsKeyboard
          onchange={(event) => commitWrap(event.currentTarget.checked)}
        />
        wrap
      </label>
      <button type="button" data-part="close" aria-label="close" use:keepsKeyboard onclick={closePage}>close</button>
    </header>
    <textarea
      bind:this={field}
      class="note-page-field"
      aria-label="note text"
      spellcheck="false"
      wrap={note.props.wrap === false ? "off" : "soft"}
      style:font-size="{placement.fontSize}px"
      style:line-height={LINE_HEIGHT_RATIO}
      style:white-space={note.props.wrap === false ? "pre" : "pre-wrap"}
      use:typedValue={String(note.props.text ?? "")}
      onfocus={() => note && store.openNote(note.id)}
      oninput={(event) => (store.noteText = event.currentTarget.value)}
      onblur={noteBlurred}
      onkeydown={noteKeydown}
    ></textarea>
  </section>
{/if}
