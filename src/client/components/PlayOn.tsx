import type { MenuAction } from "./RowMenu";
import { deviceId } from "@/session/device-id";
import { missingPlace, placeName, playDevices, playPlace } from "@/session/play-ways";
import { thisDevice } from "@/session/presentation";
import { useOptionalSessionGate } from "@/session/session-context";
import { playbackControls } from "@/session/playback-controls";
import type { PlayOutput } from "../../shared/play-on";

/** Where an item can play: the online Devices, this window's first, and where Play goes. */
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
    /** Devices that play together, by name. */
    groups: state?.groups ?? [],
    /** The Devices ordinary Play starts on. */
    place,
    queueAllowed: playbackControls(state).queue,
    /** Why Play doesn't go where this Device chose. */
    missing: missingPlace(state, here, self),
    /** Puts that away for good, once the Device it chose can't come back. */
    forgetPlace:
      session && state?.playsOn?.missing?.reason === "removed"
        ? () => void session.run({ type: "playsOn", deviceId: null })
        : undefined,
    /** A Play label with where it plays, unless only here: "Play on Kitchen speaker + 1". */
    on,
    /** Plays, with Play on's Devices passed to `work` for its request, then says where it plays. */
    play: async <T,>(work: (on?: PlayOutput[]) => Promise<T>, on?: PlayOutput[]) => {
      const result = await work(on);
      return result;
    },
  };
}

export const FROM_START = "Play from the start";
const wayVerbs = [FROM_START, "Play next", "Queue", "Queue all"];
/** The ways to play among an item's verbs, in the one order they have everywhere: Play on's Devices, then these. */
export const waysOf = (actions: MenuAction[]) => [
  ...actions.filter((action) => action.playOn),
  ...wayVerbs.flatMap((verb) => actions.filter((action) => action.label === verb)),
];
