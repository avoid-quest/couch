import type { FxSettings } from "../../shared/fx";

export type FxSave = { playbackId: string; settings: FxSettings };

/**
 * FX's edits on their way to Core. Switches, adds and removals go at once; a knob's drag waits until it settles.
 * One save is in flight at a time and the newest edit waits behind it, so Core always ends on the latest one.
 * Every edit names its item: one for an item that is no longer playing is dropped, never sent to the next.
 */
export function createFxSaves(send: (save: FxSave) => Promise<void>, wait = 150) {
  let playbackId: string | undefined;
  let draft: FxSave | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let next: FxSave | null = null;
  let sending = false;

  const pump = async () => {
    if (sending || !next) return;
    const save = next;
    next = null;
    sending = true;
    // `send` reports its own failures; one that throws still lets the next save through.
    await send(save).catch(() => undefined);
    sending = false;
    void pump();
  };
  const queue = (save: FxSave) => {
    if (save.playbackId !== playbackId) return;
    next = save;
    void pump();
  };
  const cancel = () => {
    clearTimeout(timer);
    draft = null;
  };
  const flush = () => {
    const pending = draft;
    cancel();
    if (pending) queue(pending);
  };

  return {
    /** The item FX now edits; edits still waiting for another one are dropped. */
    target(id: string) {
      if (id === playbackId) return;
      playbackId = id;
      cancel();
      if (next?.playbackId !== id) next = null;
    },
    now(save: FxSave) {
      cancel();
      queue(save);
    },
    later(save: FxSave) {
      clearTimeout(timer);
      draft = save;
      timer = setTimeout(flush, wait);
    },
    flush,
  };
}
