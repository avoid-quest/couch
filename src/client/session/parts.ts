import { useState } from "react";
import { catchTaps } from "@avoid.quest/media/player";
import { failed } from "../toasts";
import { waitForTap } from "./tap-to-hear";

// What only some Devices need loads here and nowhere else: the player, synced sound and live sharing. A phone that is
// only a remote never asks for any of it, but for what plays Live while there is one to join.
const part = <T>(load: () => Promise<T>) => {
  let loading: Promise<T> | undefined;
  return () =>
    (loading ??= load().catch((cause: unknown) => {
      // Offline, or an update took its files away. Whoever needs it next asks again, in Safari thanks to `lateParts`
      // (vite.config.ts).
      loading = undefined;
      throw new Error("This didn't load. Check that you're on the same Wi-Fi, then try again.", {
        cause,
      });
    }));
};
let player: typeof import("./renderer") | undefined;
/** Places for the picture that wait for the player, also when it only loads at a later try. */
const places = new Set<() => void>();
export const loadPlayer = part(async () => {
  player = await import("./renderer");
  for (const show of places) show();
  places.clear();
  return player;
});
export const loadLive = part(() => import("./live"));
const loadSyncedSound = part(() => import("./sendspin"));
/** Sharing from this Device. What stops it comes with what starts it, so it is there while it is needed. */
export const loadShare = part(async () => {
  const [{ ShareDialog }, { SharingCapsule }] = await Promise.all([
    import("../sections/share/ShareDialog"),
    import("../sections/share/SharingCapsule"),
  ]);
  return { ShareDialog, SharingCapsule };
});

export const loadQr = part(() => import("qrcode.react"));

/** A part of the page, there once `ask` has loaded it. */
export function usePart<T>(load: () => Promise<T>) {
  const [loaded, setLoaded] = useState<T>();
  const ask = () =>
    void load().then(setLoaded, (error: Error) => {
      failed("Couldn't open this", error, { retry: ask });
    });
  return [loaded, ask] as const;
}

/** Once the page has nothing better to do. Safari has no idle callback. */
export const whenIdle = (work: () => void, options?: IdleRequestOptions) => {
  if ("requestIdleCallback" in globalThis) requestIdleCallback(work, options);
  else setTimeout(work);
};

/** Loads a part ahead of its first use, once the page has nothing better to do. A failure waits for that use. */
export const prepare = (load: () => Promise<unknown>) =>
  whenIdle(() => void load().catch(() => {}));

// An iPhone lets only the elements play that were there at a tap, so a tap before the player is there is for these.
let stopCatching: ReturnType<typeof catchTaps> = () => [];
export const catchEarlyTaps = () => {
  stopCatching = catchTaps();
};
export const takeTappedElements = () => stopCatching();

/** Shows the picture inside `parent` (a React 19 ref callback). It plays on while it moves, within one task. */
export function renderInto(parent: HTMLElement | null) {
  if (!parent) return;
  let undo: (() => void) | undefined;
  const show = () => {
    undo = player?.renderInto(parent);
  };
  if (player) show();
  else {
    places.add(show);
    void loadPlayer().catch(() => {});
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
// Not in a page nobody sees, nor in one that hears Live already.
const mayJoin = () => {
  const [on, , , , live] = listening ?? [];
  return isToJoin && !document.hidden && !(on && live);
};
/** Ahead of a join its files load, and on a phone its Worker starts, so that the press only has to connect. */
export const readyLive = () => {
  if (mayJoin())
    prepare(async () => {
      if (!mayJoin()) return;
      const [ahead, sound] = await Promise.all([import("./live-player"), loadSyncedSound()]);
      livePlayer = ahead;
      // A computer saves little by a Worker that waited, and its sound fell behind nearly twice as often with one in
      // the first two minutes.
      if (mayJoin() && !sound.playsWorklets()) livePlayer.getReady();
    });
};
/** Whether there is a Live this page could join. */
export function liveToJoin(is: boolean) {
  if (is === isToJoin) return;
  isToJoin = is;
  if (is) readyLive();
  else livePlayer?.endReady();
}

/**
 * The player, ahead of a Play that is likely here. Not while there is a Live: then everybody opens Couch at once, and
 * what they load holds up the sound of all who listen. A Play loads it then.
 */
export const preparePlayer = () => prepare(async () => void (isToJoin || (await loadPlayer())));

/** Synced sound, as Core last asked for it. */
export function listen(...wanted: Listen) {
  const [on, watch] = wanted;
  // It never played here, so there is nothing to stop.
  if (!listening && !on && !watch) return;
  listening = wanted;
  readyLive();
  void loadSyncedSound().then(
    (sound) => sound.listen(...listening!),
    (error: unknown) => {
      if (listening !== wanted) return;
      // Core stopped it before it could load.
      if (!on && !watch) return waitForTap(null);
      failed("The sound didn't start.", error);
      waitForTap(() => listen(...listening!));
    },
  );
}
