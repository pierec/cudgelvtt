import { describe, expect, it, vi } from "vitest";

import { keepsLabelKeyboard } from "../src/board/fields";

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
