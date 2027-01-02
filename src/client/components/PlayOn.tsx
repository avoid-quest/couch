import { deviceId } from "@/session/device-id";
import {
  missingPlace,
  placeName,
  playDevices,
  playPlace,
} from "@/session/play-ways";
import { playbackControls } from "@/session/playback-controls";
import { thisDevice } from "@/session/presentation";
import { useOptionalSessionGate } from "@/session/session-context";

import type { PlayOutput } from "../../shared/play-on";
import type { MenuAction } from "./RowMenu";

export function usePlayOn() {
  const session = useOptionalSessionGate(),
    state = session?.state;
  const here = deviceId(),
    self = thisDevice();
  const place = playPlace(state, here);
  const on = (label: string, ids = place) =>
    ids.length === 1 && ids[0] === here
      ? label
      : `${label} on ${placeName(state, ids, here, self)}`;
  return {
    devices: playDevices(state, here, self),
    groups: state?.groups ?? [],
    place,
    queueAllowed: playbackControls(state).queue,
    missing: missingPlace(state, here, self),
    forgetPlace:
      session && state?.playsOn?.missing?.reason === "removed"
        ? () => void session.run({ type: "playsOn", deviceId: null })
        : undefined,
    on,
    play: async <T,>(
      work: (on?: PlayOutput[]) => Promise<T>,
      where?: PlayOutput[]
    ) => {
      const result = await work(where);
      return result;
    },
  };
}

export const FROM_START = "Play from the start";
const wayVerbs = [FROM_START, "Play next", "Queue", "Queue all"];
export const waysOf = (actions: MenuAction[]) => [
  ...actions.filter((action) => action.playOn),
  ...wayVerbs.flatMap((verb) =>
    actions.filter((action) => action.label === verb)
  ),
];
