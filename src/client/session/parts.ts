import { catchTaps } from "@avoid.quest/media/player";
import { useCallback, useState } from "react";

import { present } from "../../shared/present";
import { ignore } from "../ignore";
import { failed } from "../toasts";
import { waitForTap } from "./tap-to-hear";

const part = <T>(load: () => Promise<T>) => {
  let loading: Promise<T> | undefined;
  return () =>
    (loading ??= load().catch((cause: unknown) => {
      loading = undefined;
      throw new Error(
        "This didn't load. Check that you're on the same Wi-Fi, then try again.",
        {
          cause,
        }
      );
    }));
};
let player: typeof import("./renderer") | undefined;
const places = new Set<() => void>();
export const loadPlayer = part(async () => {
  player = await import("./renderer");
  for (const show of places) show();
  places.clear();
  return player;
});
export const loadLive = part(() => import("./live"));
const loadSyncedSound = part(() => import("./sendspin"));
export const loadShare = part(async () => {
  const [{ StartShare }, { SharingPill }] = await Promise.all([
    import("../sections/share/StartShare"),
    import("../sections/share/SharingPill"),
  ]);
  return { StartShare, SharingPill };
});

export const loadQr = part(() => import("qrcode.react"));

export function usePart<T>(load: () => Promise<T>) {
  const [loaded, setLoaded] = useState<T>();
  const ask = useCallback(
    function ask() {
      void load().then(setLoaded, (reason: unknown) => {
        failed("Couldn't open this", reason, { retry: ask });
      });
    },
    [load]
  );
  return [loaded, ask] as const;
}

export const whenIdle = (work: () => void, options?: IdleRequestOptions) => {
  if ("requestIdleCallback" in globalThis) requestIdleCallback(work, options);
  else setTimeout(work);
};

export const prepare = (load: () => Promise<unknown>) =>
  whenIdle(() => void load().catch(ignore));

let stopCatching: ReturnType<typeof catchTaps> = () => [];
export const catchEarlyTaps = () => {
  stopCatching = catchTaps();
};
export const takeTappedElements = () => stopCatching();

export function renderInto(parent: HTMLElement | null) {
  if (!parent) return;
  let undo: (() => void) | undefined;
  const show = () => {
    undo = player?.renderInto(parent);
  };
  if (player) show();
  else {
    places.add(show);
    void loadPlayer().catch(ignore);
  }
  return () => {
    places.delete(show);
    undo?.();
  };
}

type Listen = Parameters<(typeof import("./sendspin"))["listen"]>;
let listening: Listen | undefined;

let isToJoin = false,
  livePlayer: typeof import("./live-player") | undefined;
const mayJoin = () => {
  const on = listening?.[0],
    live = listening?.[4];
  return isToJoin && !document.hidden && !(on && live);
};
export const readyLive = () => {
  if (mayJoin())
    prepare(async () => {
      if (!mayJoin()) return;
      const [ahead, sound] = await Promise.all([
        import("./live-player"),
        loadSyncedSound(),
      ]);
      livePlayer = ahead;
      if (mayJoin() && !sound.playsWorklets()) livePlayer.getReady();
    });
};
export function liveToJoin(is: boolean) {
  if (is === isToJoin) return;
  isToJoin = is;
  if (is) readyLive();
  else livePlayer?.endReady();
}

export const preparePlayer = () =>
  prepare(async () => {
    if (!isToJoin) await loadPlayer();
  });

export function listen(...wanted: Listen) {
  const [on, watch] = wanted;
  if (!listening && !on && !watch) return;
  listening = wanted;
  readyLive();
  void loadSyncedSound().then(
    (sound) => sound.listen(...present(listening, "What to listen to")),
    (reason: unknown) => {
      if (listening !== wanted) return;
      if (!on && !watch) return waitForTap(null);
      failed("The sound didn't start.", reason);
      waitForTap(() => listen(...present(listening, "What to listen to")));
    }
  );
}
