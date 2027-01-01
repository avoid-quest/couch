import { heldOutOf } from "../../shared/live-input";
import type { PlayOutput } from "../../shared/play-on";
import type {
  Action,
  DeviceSummary,
  Output,
  PlaybackSummary,
  ReceiverState,
} from "../../shared/protocol";
import { placeOf } from "./playing-now";
import type { ClientSessionState } from "./session";

type State = ClientSessionState | null | undefined;
const served = (state: State, id: string) =>
  state?.playbacks?.find((playback) =>
    playback.outputs.some((output) => output.deviceId === id)
  );

export const chooserRequest = (state: ClientSessionState) => {
  const playback = state.playbacks?.find((item) => item.id === state.playback);
  return playback?.choosing ? `${playback.id}:${playback.choosing}` : null;
};
export const reopens = (dismissed: string | null, request: string | null) =>
  !!request && request !== dismissed;
export const chooserFor = (
  request: string | null,
  playback: string | null,
  requested: string | null | undefined
) =>
  request ??
  (playback && requested?.startsWith(`${playback}:`) ? requested : null);
export const choosesHere = (
  action: Action,
  before: ClientSessionState | null,
  after: ClientSessionState | null
) => {
  if (!after || chooserRequest(after)) return false;
  const playback = after.playbacks?.find((item) => item.id === after.playback);
  if (!playback?.liveSourceId) return false;
  const source = after.liveSources?.find(
    (source) => source.id === playback.liveSourceId
  );
  if (action.type === "play")
    return (
      action.entryId === after.currentEntryId &&
      !!source &&
      !playback.outputs.some(
        (output) =>
          (output.sound && source.audio) || (output.picture && source.video)
      )
    );
  return (
    action.type === "playLive" &&
    action.playNow !== false &&
    playback.liveSourceId === action.sourceId &&
    !!source &&
    heldOutOf(source) === (action.deviceId ?? before?.playsOn?.deviceId)
  );
};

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
export type Picker = {
  choose?: string;
  inSync?: boolean;
  rows: Row[];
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
const control = (reason: Reason | false | undefined): Control =>
  reason ? { enabled: false, reason } : { enabled: true };

export function picker(
  state: ClientSessionState,
  { here }: { here: string }
): Picker {
  const outputs = state.outputs ?? [];
  const output = (id: string) => outputs.find((item) => item.deviceId === id);
  const playback = state.playbacks?.find((item) => item.id === state.playback);
  const source = state.liveSources?.find(
    (item) => item.id === playback?.liveSourceId
  );
  const audioOnly = !!playback?.audioOnly,
    silent = source?.audio === false;
  const sharingOf = (id: string) =>
    state.devices?.find((device) => device.id === id)?.sharing;
  const isHost =
    state.devices?.find((device) => device.id === here)?.host === true;
  const privately = [
    ...outputs,
    ...(playback?.held ? [playback.held] : []),
  ].filter(
    (item) =>
      item.deviceId !== here &&
      ((item.picture && sharingOf(item.deviceId)?.video !== true) ||
        (item.sound && sharingOf(item.deviceId)?.audio !== true))
  );
  const waiting = !!source && !outputs.length;
  const named = placeOf(state, { outputs }, here);
  const rank = (id: string) =>
    output(id)
      ? named.includes(id)
        ? named.indexOf(id)
        : named.length
      : outputs.length + (id === here ? 0 : 1);
  const devices = (state.devices ?? [])
    .filter((device) => !source || heldOutOf(source) !== device.id)
    .toSorted((a, b) => rank(a.id) - rank(b.id));
  const title = state.queue.find(
    (entry) => entry.id === state.currentEntryId
  )?.title;
  const rows = devices.map((device): Row => {
    const current = output(device.id);
    const mine = device.id === here;
    const speakers = mine || device.sharing?.audio === true,
      screen = mine || device.sharing?.video === true;
    const audio = !silent && speakers,
      video = screen && !audioOnly;
    const hostOnly = !!playback?.hostOnly && !current;
    const occupied =
        served(state, device.id) ??
        state.playbacks?.find((item) => item.held?.deviceId === device.id),
      channel =
        occupied?.outputs.find((item) => item.deviceId === device.id) ??
        occupied?.held;
    const privateOutput =
      (!!channel?.picture && device.sharing?.video !== true) ||
      (!!channel?.sound && device.sharing?.audio !== true);
    const elsewhere = !!occupied && occupied.id !== state.playback,
      listening =
        elsewhere && !mine && occupied.mode === "live" && "Listening live",
      moved =
        (elsewhere && privateOutput && !mine && "Private") ||
        (listening && !isHost && listening);
    const offline = !device.online && "Off",
      lock = offline || (hostOnly && "Can't play this");
    const pictureOn = !!current?.picture && !audioOnly,
      soundOn = !!current?.sound && !silent;
    const leave: Action = {
      type: "output",
      deviceId: device.id,
      ...(current?.picture ? { picture: false } : {}),
      ...(current?.sound ? { level: 0 } : {}),
    };
    const leaving =
      !!current &&
      ((current.picture && !screen) || (current.sound && !speakers)) &&
      "Private";
    const pictureReason =
      lock || (audioOnly && "No picture") || (!screen && "Private") || moved;
    const soundReason =
      lock || (silent && "No sound") || (!speakers && "Private") || moved;
    const picture: Channel = pictureOn
      ? {
          on: true,
          ...control(pictureReason || (!soundOn && leaving)),
          action: soundOn
            ? { type: "output", deviceId: device.id, picture: false }
            : leave,
        }
      : {
          on: false,
          ...control(pictureReason),
          action: { type: "output", deviceId: device.id, picture: true },
        };
    const withScreen = audioOnly && screen && !current?.picture;
    const sound: Channel = soundOn
      ? {
          on: true,
          ...control(soundReason || (!pictureOn && leaving)),
          action: pictureOn
            ? { type: "output", deviceId: device.id, level: 0 }
            : leave,
        }
      : {
          on: false,
          ...control(soundReason),
          action: {
            type: "output",
            deviceId: device.id,
            ...(withScreen ? { picture: true } : {}),
            level: device.volume || 50,
          },
        };
    const plays: Channel = current
      ? { on: true, ...control(lock || leaving), action: leave }
      : {
          on: false,
          ...control(lock || (!audio && !video && "Private") || moved),
          action: {
            type: "output",
            deviceId: device.id,
            ...(screen ? { picture: true } : {}),
            ...(audio ? { level: device.volume || 50 } : {}),
          },
        };
    const alone =
      outputs.length > 0 &&
      outputs.every((item) => item.deviceId === device.id) &&
      !playback?.held;
    const busy =
      elsewhere && occupied.outputs.some((item) => item.deviceId === device.id)
        ? occupied
        : undefined;
    const locked =
      !picture.enabled &&
      !sound.enabled &&
      (picture.reason === "Private" || sound.reason === "Private") &&
      "Private";
    const status =
      lock ||
      (current && receiverStatus(current)) ||
      locked ||
      (busy ? playsNow(busy) : "");
    return {
      device,
      output: current,
      mine,
      status,
      failed: !!current?.error,
      plays,
      showsPictures: !audioOnly && (screen || pictureOn),
      picture,
      sound,
      level: {
        value: soundOn ? device.volume : 0,
        sound: soundOn,
        ...control(soundReason),
      },
      move: alone
        ? undefined
        : control(
            lock ||
              moved ||
              (((!audio && !video) ||
                (privateOutput && !mine) ||
                privately.some((item) => item.deviceId !== device.id)) &&
                "Private")
          ),
      sync:
        audio && current?.sound && current.delayActive
          ? { delay: current.delay ?? 0 }
          : undefined,
    };
  });
  return {
    choose: waiting ? `Choose where ${title ?? "it"} plays` : undefined,
    inSync:
      source &&
      !(source.audioDelivery === "pcm" && !source.video) &&
      (outputs.length > 1 || playback?.inSync)
        ? !!playback?.inSync
        : undefined,
    rows,
  };
}

export const soundActions = (row: Row, action: Action): Action[] =>
  row.device.muted && action.type === "output" && !!action.level
    ? [action, { type: "mute", deviceId: row.device.id, muted: false }]
    : [action];

export const volumeAction = ({ device, level }: Row, volume: number): Action =>
  volume && volume !== level.value
    ? { type: "output", deviceId: device.id, level: volume }
    : { type: "volume", deviceId: device.id, volume };

export const cantMix = (state: ClientSessionState) =>
  !!state.player.cantMix &&
  state.playbacks?.find((playback) => playback.id === state.playback)
    ?.delivery === "direct";

export function noTone(state: ClientSessionState, id: string) {
  const playing = served(state, id);
  const why =
    playing?.mode === "live"
      ? "in a Live"
      : playing?.delivery === "webrtc"
        ? "with a shared screen or sound"
        : playing && playing.id === state.playback && cantMix(state)
          ? "in this device's browser with what plays now"
          : undefined;
  return why && `Bass and Treble don't work ${why}. What you set stays.`;
}

export type Filter =
  | "picture"
  | "sound"
  | "sync"
  | "behind"
  | "error"
  | "offline";
const filterLabels: Record<Filter, string> = {
  picture: "Picture",
  sound: "Sound",
  sync: "In sync",
  behind: "Weak connection",
  error: "Can't play",
  offline: "Off",
};
const isFilter = (name: string): name is Filter =>
  Object.hasOwn(filterLabels, name);
const filtersOf = (row: Row): Filter[] => [
  ...(row.picture.on ? ["picture" as const] : []),
  ...(row.level.sound ? ["sound" as const] : []),
  ...(row.output?.delayActive ? ["sync" as const] : []),
  ...(row.output?.state === "behind" || row.output?.state === "stalled"
    ? ["behind" as const]
    : []),
  ...(row.output?.error || row.output?.state === "cant-play"
    ? ["error" as const]
    : []),
  ...(!row.device.online ? ["offline" as const] : []),
];
export const counts = (rows: Row[]) =>
  Object.keys(filterLabels)
    .filter(isFilter)
    .map((filter) => ({
      filter,
      label: filterLabels[filter],
      count: rows.filter((row) => filtersOf(row).includes(filter)).length,
    }))
    .filter((item) => item.count > 0);

export type Order = { playing: string[]; rest: string[] };
export const orderOf = (rows: Row[]): Order => ({
  playing: rows.filter((row) => row.output).map((row) => row.device.id),
  rest: rows.filter((row) => !row.output).map((row) => row.device.id),
});
export const crowded = 8;

export function arrange(
  rows: Row[],
  order: Order = orderOf(rows),
  filter: Filter | null = null,
  query = ""
) {
  const known = new Set([...order.playing, ...order.rest]),
    byId = new Map(rows.map((row) => [row.device.id, row]));
  const fresh = orderOf(rows.filter((row) => !known.has(row.device.id)));
  const pick = (ids: string[]) => ids.flatMap((id) => byId.get(id) ?? []);
  const needle = query.trim().toLocaleLowerCase();
  const shown = (row: Row) =>
    (!filter || filtersOf(row).includes(filter)) &&
    (!needle || row.device.name.toLocaleLowerCase().includes(needle));
  const folded = (row: Row) => !row.device.online && !row.output;
  const all = [
    ...pick([...order.playing, ...fresh.playing]),
    ...pick([...order.rest, ...fresh.rest]),
  ];
  const playing = pick([...order.playing, ...fresh.playing]).filter(
    (row) => !folded(row)
  );
  const rest = pick([...order.rest, ...fresh.rest]).filter(
    (row) => !folded(row)
  );
  return {
    playing: playing.filter(shown),
    rest: rest.filter(shown),
    offline: all.filter(folded).filter(shown),
    listed: playing.length + rest.length,
  };
}

export function hereToo(rows: Row[]) {
  const mine = rows.find((row) => row.mine);
  if (!mine || mine.output) return null;
  const { device } = mine,
    others = rows.filter((row) => row.output);
  const heard = others.filter((row) => row.sound.on && row.device.online);
  const kept = heard.find((row) => !row.sound.enabled);
  const leaves = ({ device: { online, sharing }, output }: Row) =>
    !online &&
    (!output?.picture || !!sharing?.video) &&
    (!output?.sound || !!sharing?.audio);
  const outputs: PlayOutput[] = [
    { deviceId: device.id, picture: false, sound: true },
    ...others
      .filter((row) => !leaves(row))
      .map((row) => ({
        deviceId: row.device.id,
        ...(row.sound.on && row.device.online ? { sound: false } : {}),
      })),
  ];
  const actions: Action[] = [
    ...(device.muted
      ? [{ type: "mute", muted: false, deviceId: device.id } as const]
      : []),
    ...(device.volume
      ? []
      : [{ type: "volume", volume: 50, deviceId: device.id } as const]),
    { type: "arrange", outputs },
  ];
  return {
    mine,
    sound: mine.showsPictures &&
      heard.length > 0 && {
        ...control(mine.sound.reason ?? kept?.sound.reason),
        actions,
      },
  };
}

export function playOnTargets(state: State, here: string) {
  const online = (state?.devices ?? [])
    .filter(
      (device) =>
        device.online &&
        (device.id === here || device.sharing?.audio || device.sharing?.video)
    )
    .toSorted((a, b) => Number(b.id === here) - Number(a.id === here));
  return online.length > 1 ? online : [];
}

export function choosesPlace(state: ClientSessionState, isTv: boolean) {
  const waiting = state.queue.find(
    (entry) => entry.id === state.currentEntryId
  );
  return !waiting || (!state.outputs?.length && !waiting.liveSourceId && !isTv);
}

export function stopsHere(
  {
    playback,
    outputs = [],
    devices = [],
  }: Pick<ClientSessionState, "playback" | "outputs" | "devices">,
  here: string
): { stop: Action; undo?: Action[] } | null {
  const own = outputs.find((output) => output.deviceId === here);
  const others = outputs.flatMap((output) => {
    const device = devices.find((item) => item.id === output.deviceId);
    return device && device.id !== here ? [{ ...output, device }] : [];
  });
  if (!playback || !own || !others.some(({ device }) => device.online))
    return null;
  const output = {
      type: "output",
      playbackId: playback,
      deviceId: here,
    } as const,
    volume = devices.find((device) => device.id === here)?.volume ?? 50;
  const mayReturn = others.some(
    ({ picture, sound, device: { sharing } }) =>
      (!picture || !!sharing?.video) && (!sound || !!sharing?.audio)
  );
  return {
    stop: {
      ...output,
      ...(own.picture ? { picture: false } : {}),
      ...(own.sound ? { level: 0 } : {}),
    },
    undo: mayReturn
      ? [
          {
            ...output,
            ...(own.picture ? { picture: true } : {}),
            ...(own.sound ? { level: volume || 1 } : {}),
          },
          ...(own.sound && !volume
            ? [{ type: "volume", volume, deviceId: here } as const]
            : []),
        ]
      : undefined,
  };
}
