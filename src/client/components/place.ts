import { deviceId } from "@/session/device-id";
import { lineStart, placeName } from "@/session/play-ways";
import { placeOf } from "@/session/playing-now";
import { thisDevice } from "@/session/presentation";
import type { ClientSessionState } from "@/session/session";
import type { PlaybackSummary } from "../../shared/protocol";

/** Where a Playback plays, by default as a line of its own: "This phone + 1". Nothing while it has no device. */
export const placeText = (
  state: Pick<ClientSessionState, "devices" | "playsOn"> | null,
  playback: Pick<PlaybackSummary, "outputs">,
  self = lineStart(thisDevice()),
) =>
  playback.outputs.length
    ? placeName(state, placeOf(state, playback, deviceId()), deviceId(), self)
    : undefined;
