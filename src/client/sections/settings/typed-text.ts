export type TypedText = {
  /** What is typed and not saved yet; null while the field shows what is. */
  text: string | null;
  isSaved: boolean;
  error: unknown;
};
type Save = (text: string) => Promise<unknown>;

/**
 * A text that is saved once its field is left. One save runs at a time; what is typed meanwhile stays, and is saved
 * after it if the field is left by then. `onLost` hears of a save that fails when nobody sees the field any more.
 */
export function createTypedText(onLost: (error: unknown) => void) {
  let state: TypedText = { text: null, isSaved: false, error: null };
  let running: string | null = null;
  let next: ((saved?: string) => void) | null = null;
  let isGone = false;
  const listeners = new Set<() => void>();
  const set = (change: Partial<TypedText>) => {
    state = { ...state, ...change };
    listeners.forEach((listener) => listener());
  };
  const run = async (text: string, onSave: Save) => {
    running = text;
    let saved: string | undefined;
    try {
      await onSave(text);
      saved = text;
      if (state.text?.trim() === text) set({ text: null, isSaved: true });
    } catch (error) {
      set({ error });
      if (isGone) onLost(error);
    }
    running = null;
    const waiting = next;
    next = null;
    waiting?.(saved);
  };
  const save = (saved: string, onSave: Save) => {
    const text = state.text?.trim();
    if (text === undefined || text === running) return;
    if (running !== null) next = (now = saved) => save(now, onSave);
    else if (!text || text === saved) set({ text: null, error: null });
    else void run(text, onSave);
  };
  return {
    get: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    type: (text: string) => {
      next = null;
      set({ text, isSaved: false, error: null });
    },
    save,
    /** Back to what is saved. */
    undo: () => {
      next = null;
      set({ text: null, error: null });
    },
    shown: () => {
      isGone = false;
    },
    /** The page is left with the field on it, as by the browser's Back, which takes the focus from nothing. */
    leave: (saved: string, onSave: Save) => {
      isGone = true;
      save(saved, onSave);
    },
  };
}
