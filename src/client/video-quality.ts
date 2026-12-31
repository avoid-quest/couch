import { useCallback, useEffect, useMemo, useState } from "react";
import type { VideoQuality } from "../shared/providers";
import { playsVp9 } from "@avoid.quest/media/video";
import type { Action, DeviceSummary, SessionState, VideoQualityLabels } from "../shared/protocol";
import { isTvPresentation } from "./session/presentation";
export { supportsWebVideoQuality } from "../shared/video-quality";

// The fixed labels for video quality, which Settings and Search use. Auto plays 1080p (Core), so the choices
// offer it once, as 1080p; an explicit "1080p" from an older Couch or a playlist shows as that choice.
const videoQualityLabels: Record<VideoQuality, string> = {
  auto: "1080p",
  best: "Best",
  "1080p": "1080p",
  "720p": "720p",
  "480p": "480p",
};
const videoQualityChoice = (value: VideoQuality): VideoQuality =>
  value === "1080p" ? "auto" : value;
export const videoQualityOptions = (["best", "auto", "720p", "480p"] as const).map((value) => ({
  value,
  label: videoQualityLabels[value],
}));
const choices = ["best", "1080p", "720p", "480p"] as const;
// The current item's choices, each named by what it plays (Core's videoQualities). Choices that play the same
// picture show once, as the strictest: it keeps that picture when a later copy of the item offers more.
export function videoQualityOffers(labels: VideoQualityLabels, quality: VideoQuality = "auto") {
  const options = choices.flatMap((value, index) => {
    const label = labels[value];
    return label && !choices.slice(index + 1).some((other) => labels[other] === label)
      ? [{ value, label }]
      : [];
  });
  const current = quality === "auto" ? "1080p" : quality;
  // A current choice Core couldn't name checks none of the others.
  const playing = labels[current] ?? "";
  return {
    options,
    value: options.find((option) => option.label === playing)?.value ?? current,
    label: playing,
  };
}
const storageKey = "couch.online-video-quality";

/**
 * What a screen gets until somebody chooses: 1080p, and the best on a TV that has 4K's lines and plays it smoothly. On a
 * smaller screen nobody sees the difference, and it costs a phone its data.
 */
export const usualQuality = (
  isTv: boolean,
  { width, height }: Pick<Screen, "width" | "height">,
  density: number,
  smooth4k: boolean,
): VideoQuality =>
  isTv && smooth4k && Math.round(Math.min(width, height) * density) >= 2160 ? "best" : "auto";

let smooth4k: Promise<boolean> | undefined;
/** Whether this device says that it plays 4K smoothly without wearing itself out, in the codec Core picks for it. */
const plays4kSmoothly = () =>
  (smooth4k ??= (async () => {
    // As much as YouTube sends of a 4K video: 60 pictures a second, about 26 Mbit/s.
    const video = { width: 3840, height: 2160, framerate: 60, bitrate: 26_000_000 };
    const contentType = playsVp9()
      ? 'video/webm; codecs="vp09.00.51.08"'
      : 'video/mp4; codecs="avc1.640034"';
    const { smooth, powerEfficient } = await navigator.mediaCapabilities.decodingInfo({
      type: "media-source",
      video: { ...video, contentType },
    });
    return smooth && powerEfficient;
  })().catch(() => false));

/** What somebody chose for this Device's screen. */
function readVideoQuality(storage?: Pick<Storage, "getItem">): VideoQuality | null {
  try {
    const value = (storage ?? localStorage).getItem(storageKey);
    return value && Object.hasOwn(videoQualityLabels, value)
      ? videoQualityChoice(value as VideoQuality)
      : null;
  } catch {
    return null;
  }
}

/**
 * The quality to ask for on a Device: its own, which it tells. One that hasn't said gets 1080p. `own` is this one's,
 * whose ID is `here`.
 */
export const qualityOn = (
  devices: DeviceSummary[] | undefined,
  id: string,
  here: string,
  own: VideoQuality,
): VideoQuality =>
  id === here ? own : (devices?.find((device) => device.id === id)?.quality ?? "auto");

type Places = Pick<SessionState, "devices" | "outputs" | "playback" | "playbacks" | "playsOn">;

/**
 * The Device that shows what this one plays (`isNow`) or queues without naming any, as Core places it (`own` and
 * `viewed` in hub.ts): Play goes on with the devices that play where it goes, but leaves a Live on one's own; Queue adds
 * to what this window looks at, and where nothing plays to the Couch computer's, unless Play goes elsewhere.
 */
export function screenFor(state: Places | null | undefined, here: string, isNow: boolean): string {
  const place = state?.playsOn?.deviceId ?? here;
  const device = (id: string) => state?.devices?.find((item) => item.id === id);
  const goesOn = state?.playbacks?.find(
    ({ mode, outputs, held }) =>
      !(mode === "live" && place === here) &&
      [...outputs, ...(held ? [held] : [])].some((output) => output.deviceId === place),
  );
  const outputs = isNow ? goesOn?.outputs : state?.outputs;
  const shows = outputs?.find((output) => output.picture && device(output.deviceId)?.online);
  if (shows) return shows.deviceId;
  // A list that waits for a device plays where its Play goes.
  if (isNow || state?.playback || place !== here || device(here)?.tv) return place;
  const host = state?.devices?.find((item) => item.host && item.online);
  return host && (host.sharing?.video || host.sharing?.audio) ? host.id : place;
}

/**
 * What is played or queued asks for the quality of the screen that will show it: the first named one that shows its
 * picture, else the one Core places it on. `usual` is what a page asks for by itself: another one was chosen for this
 * item, and stays.
 */
export function forItsScreen(
  action: Action,
  { usual, own }: { usual: VideoQuality; own: VideoQuality },
  state: Places | null | undefined,
  here: string,
): Action {
  if (action.type !== "enqueueProvider" && action.type !== "enqueueWeb") return action;
  if (action.quality !== usual) return action;
  const named = action.outputs?.find((output) => output.picture !== false) ?? action.outputs?.[0];
  // What is pressed in the player goes where that plays, as what is queued does.
  const isShown = action.type === "enqueueProvider" && !!action.playbackId;
  const screen =
    named?.deviceId ?? action.deviceId ?? screenFor(state, here, !!action.playNow && !isShown);
  return { ...action, quality: qualityOn(state?.devices, screen, here, own) };
}

function saveVideoQuality(value: VideoQuality, storage?: Pick<Storage, "setItem">) {
  (storage ?? localStorage).setItem(storageKey, value);
}

export function useVideoQualityPreference() {
  const [chosen, setChosen] = useState(() => readVideoQuality());
  const [usual, setUsual] = useState<VideoQuality>("auto");
  const quality = chosen ?? usual;
  useEffect(() => {
    // Only where the answer matters.
    if (usualQuality(isTvPresentation(), screen, devicePixelRatio, true) === "auto") return;
    void plays4kSmoothly().then((smooth) => smooth && setUsual("best"));
  }, []);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const update = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) {
        setChosen(readVideoQuality());
        setError(null);
      }
    };
    window.addEventListener("storage", update);
    return () => window.removeEventListener("storage", update);
  }, []);
  const save = useCallback((value: VideoQuality) => {
    try {
      saveVideoQuality(value);
      setChosen(value);
      setError(null);
    } catch {
      setError("This browser didn't keep it. Allow this page to store data, then try again.");
    }
  }, []);
  return useMemo(() => ({ quality, save, error }), [quality, save, error]);
}

// A one-off choice that lapses when the preference changes underneath it.
export function useEnqueueVideoQuality(defaultQuality: VideoQuality) {
  const [override, setOverride] = useState<{ base: VideoQuality; quality: VideoQuality } | null>(
    null,
  );
  const quality = override?.base === defaultQuality ? override.quality : defaultQuality;
  return [
    quality,
    (value: VideoQuality) => setOverride({ base: defaultQuality, quality: value }),
    () => setOverride(null),
  ] as const;
}
