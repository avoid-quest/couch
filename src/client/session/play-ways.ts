import type { PlayOutput } from "../../shared/play-on";
import type { DeviceGroup, DeviceSummary } from "../../shared/protocol";
import type { ClientSessionState } from "./session";
import { playOnTargets, playsNow } from "./where-it-plays";

type State = ClientSessionState | null | undefined;

export function playPlace(state: State, here: string): string[] {
  const id = state?.playsOn?.deviceId ?? here;
  const mix = (state?.playbacks ?? [])
    .filter((playback) => playback.mode !== "live")
    .map(({ outputs, held }) =>
      [...outputs, ...(held ? [held] : [])].map((item) => item.deviceId)
    )
    .find((ids) => ids.includes(id));
  const online = (other: string) =>
    state?.devices?.some((device) => device.id === other && device.online);
  return [id, ...(mix ?? []).filter((other) => other !== id && online(other))];
}

type Known = Pick<ClientSessionState, "devices" | "groups"> | null | undefined;

export const groupOutputs = (
  group: DeviceGroup,
  on: readonly Pick<DeviceSummary, "id">[]
) =>
  group.outputs.filter((output) => on.some(({ id }) => id === output.deviceId));

const share = (group: DeviceGroup, ids: string[]) =>
  group.outputs.filter((output) => ids.includes(output.deviceId)).length;

export const groupAmong = (state: Known, ids: string[]) => {
  const isOff = (id: string) =>
    !state?.devices?.find((device) => device.id === id)?.online;
  return state?.groups
    ?.filter(
      (group) =>
        share(group, ids) > 1 &&
        group.outputs.every(({ deviceId: id }) => ids.includes(id) || isOff(id))
    )
    .toSorted((a, b) => share(b, ids) - share(a, ids))[0];
};

export const isNewGroup = (state: Known, ids: string[]) => {
  const group = groupAmong(state, ids);
  return ids.length > 1 && !(group && share(group, ids) === ids.length);
};

export function placeName(
  state: Known,
  ids: string[],
  here: string,
  self: string
) {
  const group = groupAmong(state, ids);
  const more = ids.length - (group ? share(group, ids) : 1);
  const first = group
    ? group.name
    : ids.includes(here)
      ? self
      : (state?.devices?.find((device) => device.id === ids[0])?.name ??
        "another device");
  return more > 0 ? `${first} + ${more}` : first;
}

export const lineStart = (self: string) => self.replace(/^t/u, "T");

export const deviceLabel = (
  device: Pick<DeviceSummary, "id" | "name">,
  here: string,
  self: string
) => (device.id === here ? lineStart(self) : device.name);

export function missingPlace(state: State, here: string, self: string) {
  const missing = state?.playsOn?.missing;
  if (!missing) return;
  const name = state?.devices?.find(
    (device) => device.id === missing.deviceId
  )?.name;
  const why =
    missing.reason === "removed" || !name
      ? "The device you chose was removed"
      : missing.reason === "offline"
        ? `${name} is offline`
        : `${name} doesn't let others play there anymore`;
  return `${why}, so Play goes to ${placeName(state, playPlace(state, here), here, self)}.`;
}

export type PlayDevice = Pick<DeviceSummary, "id" | "tv"> & {
  name: string;
  status?: string;
  picture: boolean;
  sound: boolean;
};
export function playDevices(
  state: State,
  here: string,
  self: string
): PlayDevice[] {
  return playOnTargets(state, here).map((device) => {
    const mine = device.id === here,
      playback = state?.playbacks?.find((item) =>
        item.outputs.some((output) => output.deviceId === device.id)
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
export const devicesFor = (
  {
    liveAudio,
    sharingDeviceId,
  }: { liveAudio?: boolean; sharingDeviceId?: string },
  devices: PlayDevice[]
) =>
  devices.filter(
    ({ id, sound }) => !liveAudio || (id !== sharingDeviceId && sound)
  );

export type Ticks = ReadonlyMap<string, { picture: boolean; sound: boolean }>;
export function tickDevice(
  ticks: Ticks,
  { id, picture, sound }: PlayDevice
): Ticks {
  const others = [...ticks].filter(([other]) => other !== id);
  return new Map(
    ticks.has(id) ? others : [...others, [id, { picture, sound }]]
  );
}
export function tickChannel(
  ticks: Ticks,
  id: string,
  channel: "picture" | "sound"
): Ticks {
  const tick = ticks.get(id);
  if (!tick) return ticks;
  const next = { ...tick, [channel]: !tick[channel] };
  const others = [...ticks].filter(([other]) => other !== id);
  return new Map(next.picture || next.sound ? [...others, [id, next]] : others);
}
export const tickedOutputs = (
  ticks: Ticks,
  devices: PlayDevice[],
  picture: boolean
): PlayOutput[] => {
  const ticked = devices.flatMap((device): PlayOutput[] => {
    const tick = ticks.get(device.id);
    if (!tick) return [];
    if (!picture) return [{ deviceId: device.id }];
    const shows = tick.picture && device.picture,
      sounds = tick.sound && device.sound;
    return shows || sounds
      ? [{ deviceId: device.id, picture: shows, sound: sounds }]
      : [];
  });
  return ticked.toSorted(
    (a, b) => Number(b.picture ?? false) - Number(a.picture ?? false)
  );
};
