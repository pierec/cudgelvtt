// Form fields that show a value from the board while the member edits it.

import type { Action } from "svelte/action";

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
