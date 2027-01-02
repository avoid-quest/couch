import { playsVp9 } from "@avoid.quest/media/video";
import { useCallback, useEffect, useMemo, useState } from "react";

import type {
  Action,
  DeviceSummary,
  SessionState,
  VideoQualityLabels,
} from "../shared/protocol";
import type { VideoQuality } from "../shared/providers";
import { isVideoQuality } from "../shared/video-quality";
import { isTvPresentation } from "./session/presentation";
export { supportsWebVideoQuality } from "../shared/video-quality";

const videoQualityLabels: Record<VideoQuality, string> = {
  auto: "1080p",
  best: "Best",
  "1080p": "1080p",
  "720p": "720p",
  "480p": "480p",
};
const videoQualityChoice = (value: VideoQuality): VideoQuality =>
  value === "1080p" ? "auto" : value;
export const videoQualityOptions = (
  ["best", "auto", "720p", "480p"] as const
).map((value) => ({
  value,
  label: videoQualityLabels[value],
}));
const choices = ["best", "1080p", "720p", "480p"] as const;
export function videoQualityOffers(
  labels: VideoQualityLabels,
  quality: VideoQuality = "auto"
) {
  const options = choices.flatMap((value, index) => {
    const label = labels[value];
    return label &&
      !choices.slice(index + 1).some((other) => labels[other] === label)
      ? [{ value, label }]
      : [];
  });
  const current = quality === "auto" ? "1080p" : quality;
  const playing = labels[current] ?? "";
  return {
    options,
    value: options.find((option) => option.label === playing)?.value ?? current,
    label: playing,
  };
}
const storageKey = "couch.online-video-quality";

export const usualQuality = (
  isTv: boolean,
  { width, height }: Pick<Screen, "width" | "height">,
  density: number,
  smooth4k: boolean
): VideoQuality =>
  isTv && smooth4k && Math.round(Math.min(width, height) * density) >= 2160
    ? "best"
    : "auto";

let smooth4k: Promise<boolean> | undefined;
const plays4kSmoothly = () =>
  (smooth4k ??= (async () => {
    const video = {
      width: 3840,
      height: 2160,
      framerate: 60,
      bitrate: 26_000_000,
    };
    const contentType = playsVp9()
      ? 'video/webm; codecs="vp09.00.51.08"'
      : 'video/mp4; codecs="avc1.640034"';
    const { smooth, powerEfficient } =
      await navigator.mediaCapabilities.decodingInfo({
        type: "media-source",
        video: { ...video, contentType },
      });
    return smooth && powerEfficient;
  })().catch(() => false));

function readVideoQuality(
  storage?: Pick<Storage, "getItem">
): VideoQuality | null {
  try {
    const value = (storage ?? localStorage).getItem(storageKey);
    return isVideoQuality(value) ? videoQualityChoice(value) : null;
  } catch {
    return null;
  }
}

export const qualityOn = (
  devices: DeviceSummary[] | undefined,
  id: string,
  here: string,
  own: VideoQuality
): VideoQuality =>
  id === here
    ? own
    : (devices?.find((device) => device.id === id)?.quality ?? "auto");

type Places = Pick<
  SessionState,
  "devices" | "outputs" | "playback" | "playbacks" | "playsOn"
>;

const outputsForPlace = (
  state: Places | null | undefined,
  place: string,
  here: string,
  isNow: boolean
) => {
  if (!isNow) return state?.outputs;
  return state?.playbacks?.find(
    ({ mode, outputs, held }) =>
      !(mode === "live" && place === here) &&
      [...outputs, ...(held ? [held] : [])].some(
        (output) => output.deviceId === place
      )
  )?.outputs;
};

const sharedHostId = (state: Places | null | undefined) => {
  const host = state?.devices?.find((item) => item.host && item.online);
  return host && (host.sharing?.video || host.sharing?.audio)
    ? host.id
    : undefined;
};

export function screenFor(
  state: Places | null | undefined,
  here: string,
  isNow: boolean
): string {
  const place = state?.playsOn?.deviceId ?? here;
  const device = (id: string) => state?.devices?.find((item) => item.id === id);
  const outputs = outputsForPlace(state, place, here, isNow);
  const shows = outputs?.find(
    (output) => output.picture && device(output.deviceId)?.online
  );
  if (shows) return shows.deviceId;
  if (isNow || state?.playback || place !== here || device(here)?.tv)
    return place;
  return sharedHostId(state) ?? place;
}

export function forItsScreen(
  action: Action,
  { usual, own }: { usual: VideoQuality; own: VideoQuality },
  state: Places | null | undefined,
  here: string
): Action {
  if (action.type !== "enqueueProvider" && action.type !== "enqueueWeb")
    return action;
  if (action.quality !== usual) return action;
  const named =
    action.outputs?.find((output) => output.picture !== false) ??
    action.outputs?.[0];
  const isShown = action.type === "enqueueProvider" && !!action.playbackId;
  const screen =
    named?.deviceId ??
    action.deviceId ??
    screenFor(state, here, !!action.playNow && !isShown);
  return { ...action, quality: qualityOn(state?.devices, screen, here, own) };
}

function saveVideoQuality(
  value: VideoQuality,
  storage?: Pick<Storage, "setItem">
) {
  (storage ?? localStorage).setItem(storageKey, value);
}

export function useVideoQualityPreference() {
  const [chosen, setChosen] = useState(() => readVideoQuality());
  const [usual, setUsual] = useState<VideoQuality>("auto");
  const quality = chosen ?? usual;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The browser says later how well this TV plays 4K.
  useEffect(() => {
    if (
      usualQuality(isTvPresentation(), screen, devicePixelRatio, true) ===
      "auto"
    )
      return;
    void plays4kSmoothly().then((smooth) => smooth && setUsual("best"));
  }, []);
  const [error, setError] = useState<string | null>(null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Another tab of this browser may change the setting.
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
      setError(
        "This browser didn't keep it. Allow this page to store data, then try again."
      );
    }
  }, []);
  return useMemo(() => ({ quality, save, error }), [quality, save, error]);
}

export function useEnqueueVideoQuality(defaultQuality: VideoQuality) {
  const [override, setOverride] = useState<{
    base: VideoQuality;
    quality: VideoQuality;
  } | null>(null);
  const quality =
    override?.base === defaultQuality ? override.quality : defaultQuality;
  return [
    quality,
    (value: VideoQuality) =>
      setOverride({ base: defaultQuality, quality: value }),
    () => setOverride(null),
  ] as const;
}
