import { deviceId } from "@/session/device-id";
import { lineStart, placeName, playPlace } from "@/session/play-ways";
import { placeOf } from "@/session/playing-now";
import { isTvPresentation, thisDevice } from "@/session/presentation";
import type { ClientSessionState } from "@/session/session";
import { choosesPlace } from "@/session/where-it-plays";
import type { PlaybackSummary } from "../../shared/protocol";

/** Where a Playback plays, by default as a line of its own: "This phone + 1". Nothing while it has no device. */
export const placeText = (
  state: Pick<ClientSessionState, "devices" | "groups" | "playsOn"> | null,
  playback: Pick<PlaybackSummary, "outputs">,
  self = lineStart(thisDevice()),
) =>
  playback.outputs.length
    ? placeName(state, placeOf(state, playback, deviceId()), deviceId(), self)
    : undefined;

/**
 * The device that stands for what this window controls, and the place by name: where it plays, else where Play goes. A
 * share that waits has neither until somebody chooses.
 */
export function shownPlace(state: ClientSessionState) {
  const here = deviceId(),
    outputs = state.outputs ?? [];
  const isShare = !!state.queue.find((entry) => entry.id === state.currentEntryId)?.liveSourceId;
  const ids = choosesPlace(state, isTvPresentation())
    ? playPlace(state, here)
    : outputs.length
      ? placeOf(state, { outputs }, here)
      : isShare
        ? []
        : [here];
  return {
    id: ids.includes(here) ? here : ids[0],
    name: ids.length ? placeName(state, ids, here, lineStart(thisDevice())) : "Choose a device",
  };
}
