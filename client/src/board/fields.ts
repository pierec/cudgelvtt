// Form fields that show a value from the board while the member edits it.

import type { Action } from "svelte/action";

import { cleanedOffset, cleanName, cleanText } from "../domain/text-cleaning";

type Field = HTMLInputElement | HTMLSelectElement;
type TextField = HTMLInputElement | HTMLTextAreaElement;

// A text field shows `value` unless it is being typed in, and goes back to it when left.
export const typedValue: Action<TextField, string> = (node, value) => {
  let latest = value;
  const restore = (): void => {
    node.value = latest;
  };

  node.value = latest;
  node.addEventListener("blur", restore);

  return {
    update(next: string) {
      latest = next;
      if (document.activeElement !== node) {
        node.value = next;
      }
    },
    destroy() {
      node.removeEventListener("blur", restore);
    },
  };
};

export interface KeptValue {
  value: string;
  keeps: () => boolean;
}

// A text field shows `value` as `typedValue` does, except that while `keeps()` holds it keeps the text typed in it,
// focused or not.
export const typedValueKept: Action<TextField, KeptValue> = (node, initial) => {
  let latest = initial;
  const restore = (): void => {
    if (!latest.keeps()) {
      node.value = latest.value;
    }
  };

  node.value = latest.value;
  node.addEventListener("blur", restore);

  return {
    update(next: KeptValue) {
      latest = next;
      if (!next.keeps() && node.ownerDocument.activeElement !== node) {
        node.value = next.value;
      }
    },
    destroy() {
      node.removeEventListener("blur", restore);
    },
  };
};

// A picker always shows `value`.
export const shownValue: Action<Field, string> = (node, value) => {
  node.value = value;

  return {
    update(next: string) {
      node.value = next;
    },
  };
};

// A control pressed with the mouse does not take the keyboard, so Space goes on meaning pan; reached with Tab it
// is focused, and Space presses it.
export const keepsKeyboard: Action<HTMLElement> = (node) => {
  const hold = (event: MouseEvent): void => event.preventDefault();

  node.addEventListener("mousedown", hold);

  return {
    destroy() {
      node.removeEventListener("mousedown", hold);
    },
  };
};

// A label's native activation focuses its control and takes the keyboard from a field being typed in. Take over
// activation on the label: the caller applies the change, so no synthetic click changes the control or the focus.
// Clicking the control itself keeps its own behavior.
export const keepsLabelKeyboard: Action<HTMLLabelElement, () => void> = (node, apply) => {
  let current = apply;
  const activate = (event: MouseEvent): void => {
    if (event.target !== node) {
      return;
    }

    event.preventDefault();
    current();
  };

  node.addEventListener("click", activate);

  return {
    update(next: () => void) {
      current = next;
    },
    destroy() {
      node.removeEventListener("click", activate);
    },
  };
};

// A textarea grows to fit its lines as they are typed or shown from the board; while hidden it is left to size itself
// by its content. This is the fallback for browsers without `field-sizing: content`.
export const growsToFit: Action<HTMLTextAreaElement, string> = (node) => {
  const fit = (): void => {
    node.style.height = "";
    if (!node.offsetParent) {
      return;
    }

    node.style.height = "auto";
    node.style.height = `${node.scrollHeight + node.offsetHeight - node.clientHeight}px`;
  };

  fit();
  node.addEventListener("input", fit);

  return {
    update() {
      queueMicrotask(fit);
    },
    destroy() {
      node.removeEventListener("input", fit);
    },
  };
};

type Cleaner = (text: string) => string;

// A text field that shows what the member types, pastes or drops without the characters the server refuses, the
// selection kept over the same text, so the caret stays after what was inserted; text being composed is left alone until the composition ends ([UI-95], [UI-95b]).
function cleansWith(clean: Cleaner): Action<TextField> {
  return (node) => {
    const cleanField = (): void => {
      const value = node.value;
      const cleaned = clean(value);
      if (cleaned === value) {
        return;
      }

      const { selectionStart, selectionEnd, selectionDirection } = node;
      node.value = cleaned;
      if (selectionStart !== null && selectionEnd !== null) {
        node.setSelectionRange(
          cleanedOffset(value, selectionStart, clean),
          cleanedOffset(value, selectionEnd, clean),
          selectionDirection ?? undefined,
        );
      }
    };
    const cleanUnlessComposing = (event: Event): void => {
      if (!(event as InputEvent).isComposing) {
        cleanField();
      }
    };

    node.addEventListener("input", cleanUnlessComposing);
    node.addEventListener("compositionend", cleanField);

    return {
      destroy() {
        node.removeEventListener("input", cleanUnlessComposing);
        node.removeEventListener("compositionend", cleanField);
      },
    };
  };
}

// A note's text field or a label field.
export const cleansText: Action<TextField> = cleansWith(cleanText);

// A name field.
export const cleansName: Action<TextField> = cleansWith(cleanName);
