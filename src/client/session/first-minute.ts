import type { ClientSessionState } from "./session";
import type {
  Action,
  DeviceSummary,
  PlaybackSummary,
} from "../../shared/protocol";
import { heldOutOf } from "../../shared/live-input";
import type { RadioStation } from "../../shared/radio";

type State = Pick<ClientSessionState, "playbacks" | "devices" | "liveSources">;
const isSounding = ({ running, status }: PlaybackSummary) =>
  !!running && (status === "playing" || status === "loading");
const plays = (playback: PlaybackSummary, id: string) =>
  playback.outputs.some((output) => output.deviceId === id);

export const liveInTheHouse = (state: State, here: string) =>
  state.liveSources?.find(
    (source) => source.intent === "live" && heldOutOf(source) !== here
  );

export function playsInTheHouse(state: State, here: string) {
  const isOwnShare = (playback: PlaybackSummary) => {
    const source = state.liveSources?.find(
      (item) => item.id === playback.liveSourceId
    );
    return !!source && heldOutOf(source) === here;
  };
  return (state.playbacks ?? [])
    .filter(
      (playback) =>
        isSounding(playback) &&
        !playback.private &&
        !playback.hostOnly &&
        !plays(playback, here) &&
        !isOwnShare(playback)
    )
    .toSorted((a, b) => b.outputs.length - a.outputs.length)[0];
}

export function playsAlong(state: State, here: string) {
  const free = (state.devices ?? []).filter(
    (device) =>
      device.id !== here &&
      device.online &&
      device.sharing?.audio &&
      !state.playbacks?.some(
        (playback) => isSounding(playback) && plays(playback, device.id)
      )
  );
  return free.find((device) => device.tv) ?? free.find((device) => device.host);
}

export const playOnToo = (
  device: { id: string; volume: number },
  playback?: PlaybackSummary,
  picture = true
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

export async function playStation(
  station: RadioStation,
  other: DeviceSummary | undefined,
  {
    enqueueRadio,
    run,
  }: {
    enqueueRadio: (station: RadioStation, playNow: boolean) => Promise<boolean>;
    run: (action: Action) => Promise<boolean>;
  }
) {
  if ((await enqueueRadio(station, true)) && other)
    await run(playOnToo(other, undefined, other.sharing?.video));
}
