import { describe, expect, it, vi } from "vitest";

import { keepsLabelKeyboard, typedValueKept } from "../src/board/fields";

function label() {
  const listeners = new Map<string, (event: MouseEvent) => void>();
  const node = {
    addEventListener: (type: string, listener: (event: MouseEvent) => void) => listeners.set(type, listener),
    removeEventListener: (type: string, listener: (event: MouseEvent) => void) => {
      if (listeners.get(type) === listener) {
        listeners.delete(type);
      }
    },
  } as unknown as HTMLLabelElement;
  const click = (target: EventTarget) => {
    const event = {
      target,
      prevented: false,
      preventDefault() {
        this.prevented = true;
      },
    };
    listeners.get("click")?.(event as unknown as MouseEvent);

    return event.prevented;
  };

  return { node, click };
}

describe("keepsLabelKeyboard", () => {
  it("applies the change itself and cancels the label's own activation", () => {
    const { node, click } = label();
    const apply = vi.fn();
    const action = keepsLabelKeyboard(node, apply);

    expect(click(node)).toBe(true);
    expect(apply).toHaveBeenCalledTimes(1);
    action?.destroy?.();
  });

  it("leaves a click on the checkbox to the checkbox", () => {
    const { node, click } = label();
    const apply = vi.fn();
    const action = keepsLabelKeyboard(node, apply);

    expect(click(new EventTarget())).toBe(false);
    expect(apply).not.toHaveBeenCalled();
    action?.destroy?.();
  });

  it("calls the latest callback and stops after destroy", () => {
    const { node, click } = label();
    const first = vi.fn();
    const second = vi.fn();
    const action = keepsLabelKeyboard(node, first);

    action?.update?.(second);
    click(node);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);

    action?.destroy?.();
    click(node);
    expect(second).toHaveBeenCalledTimes(1);
  });
});

function textField(value = "") {
  const listeners = new Map<string, () => void>();
  const ownerDocument = { activeElement: null as unknown };
  const node = {
    value,
    ownerDocument,
    addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
    removeEventListener: (type: string) => listeners.delete(type),
  } as unknown as HTMLInputElement;
  const focus = (): void => void (ownerDocument.activeElement = node);
  const blur = (): void => {
    ownerDocument.activeElement = null;
    listeners.get("blur")?.();
  };

  return { node, focus, blur };
}

describe("typedValueKept", () => {
  it("goes back to the value when left, as long as nothing keeps the typed text", () => {
    const { node, focus, blur } = textField();
    typedValueKept(node, { value: "Crypt", keeps: () => false });

    focus();
    node.value = "Abbey";
    blur();

    expect(node.value).toBe("Crypt");
  });

  it("keeps the typed text when left while it is kept", () => {
    const { node, focus, blur } = textField();
    let kept = false;
    typedValueKept(node, { value: "Crypt", keeps: () => kept });

    focus();
    node.value = "Abbey";
    kept = true;
    blur();

    expect(node.value).toBe("Abbey");
  });

  it("keeps the typed text over a new value while it is kept, and shows the value once it is not", () => {
    const { node } = textField();
    let kept = true;
    const action = typedValueKept(node, { value: "Crypt", keeps: () => kept });
    node.value = "Abbey";

    action?.update?.({ value: "Vault", keeps: () => kept });
    expect(node.value).toBe("Abbey");

    kept = false;
    action?.update?.({ value: "Tomb", keeps: () => kept });
    expect(node.value).toBe("Tomb");
  });
});
