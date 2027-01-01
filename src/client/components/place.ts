import { deviceId } from "@/session/device-id";
import { lineStart, placeName, playPlace } from "@/session/play-ways";
import { placeOf } from "@/session/playing-now";
import { isTvPresentation, thisDevice } from "@/session/presentation";
import type { ClientSessionState } from "@/session/session";
import { choosesPlace } from "@/session/where-it-plays";

import type { PlaybackSummary } from "../../shared/protocol";

export const placeText = (
  state: Pick<ClientSessionState, "devices" | "groups" | "playsOn"> | null,
  playback: Pick<PlaybackSummary, "outputs">,
  self = lineStart(thisDevice())
) =>
  playback.outputs.length
    ? placeName(state, placeOf(state, playback, deviceId()), deviceId(), self)
    : undefined;

export function shownPlace(state: ClientSessionState) {
  const here = deviceId(),
    outputs = state.outputs ?? [];
  const isShare = !!state.queue.find(
    (entry) => entry.id === state.currentEntryId
  )?.liveSourceId;
  const ids = choosesPlace(state, isTvPresentation())
    ? playPlace(state, here)
    : outputs.length
      ? placeOf(state, { outputs }, here)
      : isShare
        ? []
        : [here];
  return {
    id: ids.includes(here) ? here : ids[0],
    name: ids.length
      ? placeName(state, ids, here, lineStart(thisDevice()))
      : "Choose a device",
  };
}
