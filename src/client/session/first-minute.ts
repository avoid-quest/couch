import type { ClientSessionState } from "./session";
import type { Action, DeviceSummary, PlaybackSummary } from "../../shared/protocol";
import { heldOutOf } from "../../shared/live-input";
import type { RadioStation } from "../../shared/radio";

// What a device that just joined is offered, without React: what plays in the house, or a device to play with.

type State = Pick<ClientSessionState, "playbacks" | "devices" | "liveSources">;
const isSounding = ({ running, status }: PlaybackSummary) =>
  !!running && (status === "playing" || status === "loading");
const plays = (playback: PlaybackSummary, id: string) =>
  playback.outputs.some((output) => output.deviceId === id);

/** The Live that `here` may join. It comes before what else plays: whoever joins the Couch now most likely came for it. */
export const liveInTheHouse = (state: State, here: string) =>
  state.liveSources?.find((source) => source.intent === "live" && heldOutOf(source) !== here);

/** The Playback that `here` may join: with several, the one on the most devices. A channel in mpv can't be joined. */
export function playsInTheHouse(state: State, here: string) {
  const isOwnShare = (playback: PlaybackSummary) => {
    const source = state.liveSources?.find((item) => item.id === playback.liveSourceId);
    return !!source && heldOutOf(source) === here;
  };
  return (state.playbacks ?? [])
    .filter(
      (playback) =>
        isSounding(playback) &&
        !playback.private &&
        !playback.hostOnly &&
        !plays(playback, here) &&
        !isOwnShare(playback),
    )
    .toSorted((a, b) => b.outputs.length - a.outputs.length)[0];
}

/**
 * The device to play something with: a TV that shares its speakers, else the Couch computer, while nothing sounds
 * there. Never somebody else's phone.
 */
export function playsAlong(state: State, here: string) {
  const free = (state.devices ?? []).filter(
    (device) =>
      device.id !== here &&
      device.online &&
      device.sharing?.audio &&
      !state.playbacks?.some((playback) => isSounding(playback) && plays(playback, device.id)),
  );
  return free.find((device) => device.tv) ?? free.find((device) => device.host);
}

/** A device joins with the picture too: a station has none, but a video played next shows there. */
export const playOnToo = (
  device: { id: string; volume: number },
  playback?: PlaybackSummary,
  picture = true,
): Action =>
  playback?.mode === "live" && playback.liveSourceId
    ? { type: "playLive", sourceId: playback.liveSourceId, deviceId: device.id }
    : {
        type: "output",
        deviceId: device.id,
        ...(playback ? { playbackId: playback.id } : {}),
        ...(picture ? { picture } : {}),
        level: device.volume || 50,
      };

/**
 * A station starts here and `other` plays along. An ordinary Play, which goes to this device: naming it would choose it
 * for every Play and Queue from then on, before anybody chose anything.
 */
export async function playStation(
  station: RadioStation,
  other: DeviceSummary | undefined,
  {
    enqueueRadio,
    run,
  }: {
    enqueueRadio: (station: RadioStation, playNow: boolean) => Promise<boolean>;
    run: (action: Action) => Promise<boolean>;
  },
) {
  // This window looks at what it plays, which the other device then joins.
  if ((await enqueueRadio(station, true)) && other)
    await run(playOnToo(other, undefined, other.sharing?.video));
}
