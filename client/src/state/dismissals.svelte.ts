// What Esc closes before the board acts on it, the latest opened first ([PRES-2c], [PRES-2d]). Each open panel is on
// the list while it is open and leaves it however it closes.

export class Dismissals {
  #closers: (() => void)[] = [];

  get empty(): boolean {
    return this.#closers.length === 0;
  }

  // Puts `close` on the list until the returned function takes it off again.
  register(close: () => void): () => void {
    this.#closers.push(close);

    return () => {
      this.#closers = this.#closers.filter((closer) => closer !== close);
    };
  }

  dismissLatest(): void {
    this.#closers.at(-1)?.();
  }
}

// A panel that opens and closes, on the dismiss list while it is open.
export class Dismissible {
  #open = $state(false);
  #leave: (() => void) | null = null;

  constructor(private readonly dismissals: Dismissals) {}

  get open(): boolean {
    return this.#open;
  }

  show(): void {
    if (this.#leave) {
      return;
    }

    this.#open = true;
    this.#leave = this.dismissals.register(() => this.hide());
  }

  hide(): void {
    this.#leave?.();
    this.#leave = null;
    this.#open = false;
  }

  toggle(): void {
    if (this.#open) {
      this.hide();
    } else {
      this.show();
    }
  }
}
