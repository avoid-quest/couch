import type { ClientSessionState } from "./session";
import type { Output, PlaybackSummary } from "../../shared/protocol";
import { heldOutOf, type LiveSource } from "../../shared/live-input";

// What plays in the house beside what this window controls, which the now-playing bar shows, without React.

export type Elsewhere = {
  /** What another Playback plays, and the share it plays, if it is one. */
  playbacks: { playback: PlaybackSummary; source?: LiveSource }[];
  /** What somebody shares that isn't among them: nobody plays it yet, or it's Live, which each device joins. */
  shares: LiveSource[];
};

export function playingElsewhere(state: ClientSessionState | null, here: string): Elsewhere {
  const all = state?.playbacks ?? [],
    sources = state?.liveSources ?? [];
  const sourceOf = (playback: PlaybackSummary) =>
    sources.find((source) => source.id === playback.liveSourceId);
  const isHere = (playback: PlaybackSummary) =>
    playback.outputs.some((output) => output.deviceId === here);
  // A Live nobody listens to here is one to join, whoever else does.
  const playbacks = all
    .filter(
      (playback) =>
        playback.running &&
        !playback.private &&
        playback.id !== state?.playback &&
        (playback.mode !== "live" || isHere(playback)),
    )
    .map((playback) => ({ playback, source: sourceOf(playback) }));
  const shown = new Set([
    ...playbacks.map(({ source }) => source?.id),
    // The one this window looks at is in the bar, also while it waits for a device.
    all.find((playback) => playback.id === state?.playback)?.liveSourceId,
  ]);
  // One's own Live is in the header, and one to join only where it can be heard: an audio input on this computer.
  const shares = sources.filter(
    (source) => !shown.has(source.id) && !(source.intent === "live" && heldOutOf(source) === here),
  );
  return { playbacks, shares };
}

/**
 * The Devices a Playback plays on, as it is named after them (placeName): this one leads, then where Play goes, so that
 * Play and the bar call a group the same, then one that shows the picture. One that's off keeps its place there, but
 * counts only while all are.
 */
export function placeOf(
  state: Pick<ClientSessionState, "devices" | "playsOn"> | null,
  { outputs }: Pick<PlaybackSummary, "outputs">,
  here: string,
) {
  const online = outputs.filter(({ deviceId }) =>
    state?.devices?.some((device) => device.id === deviceId && device.online),
  );
  const rank = ({ deviceId, picture }: Output) =>
    deviceId === here ? 0 : deviceId === state?.playsOn?.deviceId ? 1 : picture ? 2 : 3;
  return (online.length ? online : outputs)
    .toSorted((a, b) => rank(a) - rank(b))
    .map((output) => output.deviceId);
}
