import { heldOutOf, type LiveSource } from "../../shared/live-input";
import type { Output, PlaybackSummary } from "../../shared/protocol";
import type { ClientSessionState } from "./session";

export type Elsewhere = {
  playbacks: { playback: PlaybackSummary; source?: LiveSource }[];
  shares: LiveSource[];
};

export function playingElsewhere(
  state: ClientSessionState | null,
  here: string
): Elsewhere {
  const all = state?.playbacks ?? [],
    sources = state?.liveSources ?? [];
  const sourceOf = (playback: PlaybackSummary) =>
    sources.find((source) => source.id === playback.liveSourceId);
  const isHere = (playback: PlaybackSummary) =>
    playback.outputs.some((output) => output.deviceId === here);
  const playbacks = all
    .filter(
      (playback) =>
        playback.running &&
        !playback.private &&
        playback.id !== state?.playback &&
        (playback.mode !== "live" || isHere(playback))
    )
    .map((playback) => ({ playback, source: sourceOf(playback) }));
  const shown = new Set([
    ...playbacks.map(({ source }) => source?.id),
    all.find((playback) => playback.id === state?.playback)?.liveSourceId,
  ]);
  const shares = sources.filter(
    (source) =>
      !shown.has(source.id) &&
      !(source.intent === "live" && heldOutOf(source) === here)
  );
  return { playbacks, shares };
}

export function placeOf(
  state: Pick<ClientSessionState, "devices" | "playsOn"> | null,
  { outputs }: Pick<PlaybackSummary, "outputs">,
  here: string
) {
  const online = outputs.filter(({ deviceId }) =>
    state?.devices?.some((device) => device.id === deviceId && device.online)
  );
  const rank = ({ deviceId, picture }: Output) =>
    deviceId === here
      ? 0
      : deviceId === state?.playsOn?.deviceId
        ? 1
        : picture
          ? 2
          : 3;
  return (online.length ? online : outputs)
    .toSorted((a, b) => rank(a) - rank(b))
    .map((output) => output.deviceId);
}
