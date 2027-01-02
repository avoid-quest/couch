import type {
  Action,
  DeviceSummary,
  Output,
  PlaybackSummary,
  ReceiverState,
} from "../../shared/protocol";
import type { ClientSessionState } from "./session";

type Reason =
  | "Off"
  | "Private"
  | "Listening live"
  | "Can't play this"
  | "No picture"
  | "No sound";
export type Control = { enabled: boolean; reason?: Reason };
type Channel = Control & { on: boolean; action: Action };
export type Row = {
  device: DeviceSummary;
  output?: Output;
  mine: boolean;
  status: string;
  failed: boolean;
  plays: Channel;
  showsPictures: boolean;
  picture: Channel;
  sound: Channel;
  level: Control & { value: number; sound: boolean };
  move?: Control;
  sync?: { delay: number };
};

const receiverWords: Partial<Record<ReceiverState, string>> = {
  joining: "Joining",
  behind: "Weak connection",
  stalled: "Weak connection",
  relayed: "Through Couch",
};
export const playsNow = ({ mode, status, title }: PlaybackSummary) =>
  status === "paused"
    ? "Paused"
    : ["loading", "playing"].includes(status)
      ? `${mode === "live" ? "Listening to" : "Playing"} ${title ?? "something"}`
      : "";
export const receiverStatus = ({
  error,
  state,
}: Pick<Output, "error" | "state">) =>
  error ? `Can't play: ${error}` : ((state && receiverWords[state]) ?? "");
export const control = (reason: Reason | false | undefined): Control =>
  reason ? { enabled: false, reason } : { enabled: true };

export const served = (
  state: ClientSessionState | null | undefined,
  id: string
) =>
  state?.playbacks?.find((playback) =>
    playback.outputs.some((output) => output.deviceId === id)
  );

const isPrivate = (
  { picture, sound }: Output,
  sharing: DeviceSummary["sharing"]
) => (picture && sharing?.video !== true) || (sound && sharing?.audio !== true);

export type Playing = {
  state: ClientSessionState;
  here: string;
  playback?: PlaybackSummary;
  outputs: Output[];
  audioOnly: boolean;
  silent: boolean;
};

function playsPrivately({ state, here, playback, outputs }: Playing) {
  const sharingOf = (id: string) =>
    state.devices?.find((device) => device.id === id)?.sharing;
  return [...outputs, ...(playback?.held ? [playback.held] : [])].some(
    (item) =>
      item.deviceId !== here && isPrivate(item, sharingOf(item.deviceId))
  );
}

function whyItStays({ id, sharing }: DeviceSummary, { state, here }: Playing) {
  const occupied =
    served(state, id) ??
    state.playbacks?.find((item) => item.held?.deviceId === id);
  if (!occupied || occupied.id === state.playback || id === here) return;
  const channel =
    occupied.outputs.find((item) => item.deviceId === id) ?? occupied.held;
  if (channel && isPrivate(channel, sharing)) return "Private";
  const isHost = state.devices?.find((device) => device.id === here)?.host;
  return occupied.mode === "live" && !isHost ? "Listening live" : undefined;
}

function placeOn(device: DeviceSummary, playing: Playing) {
  const { here, playback, outputs, audioOnly, silent } = playing;
  const { id, sharing, online } = device;
  const current = outputs.find((item) => item.deviceId === id);
  const mine = id === here;
  const speakers = mine || sharing?.audio === true,
    screen = mine || sharing?.video === true;
  const isHostOnly = !!playback?.hostOnly && !current;
  const isPrivateHere = !mine && !!current && isPrivate(current, sharing);
  return {
    device,
    current,
    mine,
    audioOnly,
    silent,
    speakers,
    screen,
    audio: speakers && !silent,
    video: screen && !audioOnly,
    pictureOn: !!current?.picture && !audioOnly,
    soundOn: !!current?.sound && !silent,
    lock: !online ? "Off" : isHostOnly ? "Can't play this" : undefined,
    leaving: isPrivateHere ? "Private" : undefined,
    stays: whyItStays(device, playing),
  } as const;
}
type Place = ReturnType<typeof placeOn>;

const leave = ({ device, current }: Place): Action => ({
  type: "output",
  deviceId: device.id,
  ...(current?.picture ? { picture: false } : {}),
  ...(current?.sound ? { level: 0 } : {}),
});

function playsOf(place: Place): Channel {
  const { device, current, lock, audio, video, screen } = place;
  if (current)
    return {
      on: true,
      ...control(lock ?? place.leaving),
      action: leave(place),
    };
  return {
    on: false,
    ...control(lock ?? (!audio && !video ? "Private" : place.stays)),
    action: {
      type: "output",
      deviceId: device.id,
      ...(screen ? { picture: true } : {}),
      ...(audio ? { level: device.volume || 50 } : {}),
    },
  };
}

function channelOf(
  place: Place,
  reason: Reason | undefined,
  channel: {
    isOn: boolean;
    isLast: boolean;
    on: { picture?: true; level?: number };
    off: { picture: false } | { level: 0 };
  }
): Channel {
  const { isOn, isLast, on, off } = channel;
  const output = { type: "output", deviceId: place.device.id } as const;
  if (!isOn)
    return { on: false, ...control(reason), action: { ...output, ...on } };
  return isLast
    ? { on: true, ...control(reason ?? place.leaving), action: leave(place) }
    : { on: true, ...control(reason), action: { ...output, ...off } };
}

function pictureOf(place: Place) {
  const { audioOnly, screen, lock, stays, pictureOn, soundOn } = place;
  const missing = audioOnly ? "No picture" : !screen ? "Private" : undefined;
  return channelOf(place, lock ?? missing ?? stays, {
    isOn: pictureOn,
    isLast: !soundOn,
    on: { picture: true },
    off: { picture: false },
  });
}

function soundOf(place: Place) {
  const { device, current, audioOnly, silent, speakers, screen } = place;
  const missing = silent ? "No sound" : !speakers ? "Private" : undefined;
  const reason = place.lock ?? missing ?? place.stays;
  const withScreen = audioOnly && screen && !current?.picture;
  const sound = channelOf(place, reason, {
    isOn: place.soundOn,
    isLast: !place.pictureOn,
    on: {
      ...(withScreen ? { picture: true } : {}),
      level: device.volume || 50,
    },
    off: { level: 0 },
  });
  const level = {
    value: place.soundOn ? device.volume : 0,
    sound: place.soundOn,
    ...control(reason),
  };
  return { sound, level };
}

function moveOf(place: Place, playing: Playing) {
  const { device, lock, stays, audio, video } = place;
  const { outputs, playback } = playing;
  const isAlone =
    outputs.length > 0 &&
    outputs.every((item) => item.deviceId === device.id) &&
    !playback?.held;
  if (isAlone) return undefined;
  const isKept = (!audio && !video) || playsPrivately(playing);
  return control(lock ?? stays ?? (isKept ? "Private" : undefined));
}

function statusOf(
  place: Place,
  { picture, sound }: Pick<Row, "picture" | "sound">,
  state: ClientSessionState
) {
  const { device, current, lock } = place;
  const isLocked =
    !picture.enabled &&
    !sound.enabled &&
    (picture.reason === "Private" || sound.reason === "Private");
  const other = served(state, device.id);
  return (
    lock ||
    (current && receiverStatus(current)) ||
    (isLocked && "Private") ||
    (other && other.id !== state.playback ? playsNow(other) : "")
  );
}

export function rowOf(device: DeviceSummary, playing: Playing): Row {
  const place = placeOn(device, playing);
  const { current, mine, audioOnly, screen, audio, pictureOn } = place;
  const picture = pictureOf(place);
  const { sound, level } = soundOf(place);
  return {
    device,
    output: current,
    mine,
    status: statusOf(place, { picture, sound }, playing.state),
    failed: !!current?.error,
    plays: playsOf(place),
    showsPictures: !audioOnly && (screen || pictureOn),
    picture,
    sound,
    level,
    move: moveOf(place, playing),
    sync:
      audio && current?.sound && current.delayActive
        ? { delay: current.delay ?? 0 }
        : undefined,
  };
}
