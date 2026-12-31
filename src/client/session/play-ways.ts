import type { ClientSessionState } from "./session";
import type { DeviceSummary } from "../../shared/protocol";
import type { PlayOutput } from "../../shared/play-on";
import { playOnTargets, playsNow } from "./where-it-plays";

// Where Play goes and where else an item can play, without React. `here` is this Device's ID and `self` its
// name in a sentence ("this phone").

type State = ClientSessionState | null | undefined;

/**
 * The Devices ordinary Play starts on: the one it goes to, then the others online that play along there. A Live
 * source's audience isn't one: each listens for itself.
 */
export function playPlace(state: State, here: string): string[] {
  const id = state?.playsOn?.deviceId ?? here;
  const mix = (state?.playbacks ?? [])
    .filter((playback) => playback.mode !== "live")
    .map(({ outputs, held }) => [...outputs, ...(held ? [held] : [])].map((item) => item.deviceId))
    .find((ids) => ids.includes(id));
  const online = (other: string) =>
    state?.devices?.some((device) => device.id === other && device.online);
  return [id, ...(mix ?? []).filter((other) => other !== id && online(other))];
}

/** Devices as one place, by this one's name where it is among them, else the first one's: "Kitchen speaker + 1". */
export function placeName(
  state: Pick<ClientSessionState, "devices"> | null | undefined,
  ids: string[],
  here: string,
  self: string,
) {
  const first = ids.includes(here)
    ? self
    : (state?.devices?.find((device) => device.id === ids[0])?.name ?? "another device");
  return ids.length > 1 ? `${first} + ${ids.length - 1}` : first;
}

/** `self` where a line begins with it: "This phone". */
export const lineStart = (self: string) => self.replace(/^t/, "T");

/** A Device in a list: this one by what it is. */
export const deviceLabel = (
  device: Pick<DeviceSummary, "id" | "name">,
  here: string,
  self: string,
) => (device.id === here ? lineStart(self) : device.name);

/** Why Play doesn't go to the Device this one chose. */
export function missingPlace(state: State, here: string, self: string) {
  const missing = state?.playsOn?.missing;
  if (!missing) return;
  const name = state?.devices?.find((device) => device.id === missing.deviceId)?.name;
  const why =
    missing.reason === "removed" || !name
      ? "The device you chose was removed"
      : missing.reason === "offline"
        ? `${name} is offline`
        : `${name} doesn't let others play there anymore`;
  return `${why}, so Play goes to ${placeName(state, playPlace(state, here), here, self)}.`;
}

/** A Device an item can play on: what it plays now, and the channels this one may use there. */
export type PlayDevice = Pick<DeviceSummary, "id" | "tv"> & {
  name: string;
  status?: string;
  picture: boolean;
  sound: boolean;
};
export function playDevices(state: State, here: string, self: string): PlayDevice[] {
  return playOnTargets(state, here).map((device) => {
    const mine = device.id === here,
      playback = state?.playbacks?.find((item) =>
        item.outputs.some((output) => output.deviceId === device.id),
      );
    return {
      id: device.id,
      tv: device.tv,
      name: deviceLabel(device, here, self),
      status: playback && playsNow(playback),
      picture: mine || !!device.sharing?.video,
      sound: mine || !!device.sharing?.audio,
    };
  });
}
/** Of those, the ones an item can play on: a Live audio input has only sound, and never plays on the Device sharing it. */
export const devicesFor = (
  { liveAudio, sharingDeviceId }: { liveAudio?: boolean; sharingDeviceId?: string },
  devices: PlayDevice[],
) => devices.filter(({ id, sound }) => !liveAudio || (id !== sharingDeviceId && sound));

/** What each ticked Device plays, by its ID. */
export type Ticks = ReadonlyMap<string, { picture: boolean; sound: boolean }>;
/** A press on a Device's row: it comes in with every channel it may use, or goes. */
export function tickDevice(ticks: Ticks, { id, picture, sound }: PlayDevice): Ticks {
  const others = [...ticks].filter(([other]) => other !== id);
  return new Map(ticks.has(id) ? others : [...others, [id, { picture, sound }]]);
}
/** A press on a Device's Picture or Sound; with neither left it isn't ticked any more. */
export function tickChannel(ticks: Ticks, id: string, channel: "picture" | "sound"): Ticks {
  const tick = ticks.get(id)!,
    next = { ...tick, [channel]: !tick[channel] };
  const others = [...ticks].filter(([other]) => other !== id);
  return new Map(next.picture || next.sound ? [...others, [id, next]] : others);
}
/**
 * The ticked Devices as Play on names them, in the list's order. One that shows the picture leads: it gives the group
 * its name, and the next Play goes to it. What a Device no longer shares goes. An item without a picture leaves both
 * channels to Core.
 */
export const tickedOutputs = (
  ticks: Ticks,
  devices: PlayDevice[],
  picture: boolean,
): PlayOutput[] => {
  const ticked = devices.flatMap((device): PlayOutput[] => {
    const tick = ticks.get(device.id);
    if (!tick) return [];
    if (!picture) return [{ deviceId: device.id }];
    const shows = tick.picture && device.picture,
      sounds = tick.sound && device.sound;
    return shows || sounds ? [{ deviceId: device.id, picture: shows, sound: sounds }] : [];
  });
  return ticked.toSorted((a, b) => Number(b.picture ?? false) - Number(a.picture ?? false));
};
