import type { FxSettings } from "../../shared/fx";

export type FxSave = { playbackId: string; settings: FxSettings };

export function createFxSaves(
  send: (save: FxSave) => Promise<void>,
  wait = 150
) {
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
