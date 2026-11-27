// A synchronous typed event: `emit` calls the listeners subscribed when it starts, in the order they subscribed,
// so a listener may emit again or unsubscribe while it runs.

export type Listener<T> = (value: T) => void;

// Ends a subscription; once more does nothing.
export type Unsubscribe = () => void;

export interface Emitter<T> {
  emit(value: T): void;
  on(listener: Listener<T>): Unsubscribe;
}

// What a listener sees of an emitter: it may subscribe, never emit.
export type Listenable<T> = Pick<Emitter<T>, "on">;

export function unsubscribeAll(unsubscribes: readonly Unsubscribe[]): Unsubscribe {
  return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
}

export function createEmitter<T>(): Emitter<T> {
  const listeners: Listener<T>[] = [];

  return {
    emit(value) {
      for (const listener of [...listeners]) {
        listener(value);
      }
    },

    on(listener) {
      const subscribed: Listener<T> = (value) => listener(value);
      listeners.push(subscribed);

      return () => {
        const index = listeners.indexOf(subscribed);
        if (index >= 0) {
          listeners.splice(index, 1);
        }
      };
    },
  };
}
