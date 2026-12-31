import { useCallback, useEffect, useMemo, useState } from "react";
import type { VideoQuality } from "../shared/providers";
import type { Action, DeviceSummary, VideoQualityLabels } from "../shared/protocol";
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
 * What a screen gets until somebody chooses: 1080p, and on a TV with more lines than that the best. On a smaller screen
 * nobody sees the difference, and it costs a phone its data.
 */
export const usualQuality = (
  isTv: boolean,
  { width, height }: Pick<Screen, "width" | "height">,
  density: number,
): VideoQuality => (isTv && Math.min(width, height) * density > 1080 ? "best" : "auto");

function readVideoQuality(storage?: Pick<Storage, "getItem">): VideoQuality {
  try {
    const value = (storage ?? localStorage).getItem(storageKey);
    if (value && Object.hasOwn(videoQualityLabels, value))
      return videoQualityChoice(value as VideoQuality);
  } catch {
    // Without storage nobody chose.
  }
  return usualQuality(isTvPresentation(), screen, devicePixelRatio);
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

/**
 * What is played on Devices that are named asks for the quality of the first that shows its picture. `usual` is that of
 * where Play goes: another one was chosen for this item, and stays.
 */
export function forItsScreen(
  action: Action,
  usual: VideoQuality,
  on: (deviceId: string) => VideoQuality,
): Action {
  if (action.type !== "enqueueProvider" && action.type !== "enqueueWeb") return action;
  const shows = action.outputs?.find((output) => output.picture !== false) ?? action.outputs?.[0];
  return shows && action.quality === usual ? { ...action, quality: on(shows.deviceId) } : action;
}

function saveVideoQuality(value: VideoQuality, storage?: Pick<Storage, "setItem">) {
  (storage ?? localStorage).setItem(storageKey, value);
}

export function useVideoQualityPreference() {
  const [quality, setQuality] = useState(() => readVideoQuality());
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const update = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) {
        setQuality(readVideoQuality());
        setError(null);
      }
    };
    window.addEventListener("storage", update);
    return () => window.removeEventListener("storage", update);
  }, []);
  const save = useCallback((value: VideoQuality) => {
    try {
      saveVideoQuality(value);
      setQuality(value);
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
