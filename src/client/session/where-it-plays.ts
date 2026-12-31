import type { ClientSessionState } from "./session";
import type {
  Action,
  DeviceSummary,
  Output,
  PlaybackSummary,
  ReceiverState,
} from "../../shared/protocol";
import { placeOf } from "./playing-now";
import { heldOutOf } from "../../shared/live-input";
import type { PlayOutput } from "../../shared/play-on";

// The mixer's rules, without React: which devices it lists and in what order, what each row says, which controls it
// offers, and when it opens by itself. Core decides; these rules offer only what Core would accept, so a control is
// never enabled for a change Core refuses.

type State = ClientSessionState | null | undefined;
const served = (state: State, id: string) =>
  state?.playbacks?.find((playback) => playback.outputs.some((output) => output.deviceId === id));

/** A request to choose where a shared source plays: its playback and Core's count of requests. */
export const chooserRequest = (state: ClientSessionState) => {
  const playback = state.playbacks?.find((item) => item.id === state.playback);
  return playback?.choosing ? `${playback.id}:${playback.choosing}` : null;
};
/** The mixer opens for each new request and otherwise stays as the user left it. */
export const reopens = (dismissed: string | null, request: string | null) =>
  !!request && request !== dismissed;
/** The request a window's mixer answers: Core's, else this window's own while it views that playback. */
export const chooserFor = (
  request: string | null,
  playback: string | null,
  requested: string | null | undefined,
) => request ?? (playback && requested?.startsWith(`${playback}:`) ? requested : null);
/**
 * Play on a source's publisher, explicit or as primary Play's destination, while the source already plays:
 * Core keeps that playback, and only the requesting window opens its mixer. A waiting one
 * also opens here unless Core already asks every device (the shared, opt-in setting).
 */
export const choosesHere = (
  action: Action,
  before: ClientSessionState | null,
  after: ClientSessionState | null,
) => {
  if (!after || chooserRequest(after)) return false;
  const playback = after.playbacks?.find((item) => item.id === after.playback);
  if (!playback?.liveSourceId) return false;
  // Play from Up next can also leave the source waiting for its first receiver.
  const source = after.liveSources?.find((source) => source.id === playback.liveSourceId);
  if (action.type === "play")
    return (
      action.entryId === after.currentEntryId &&
      !!source &&
      !playback.outputs.some(
        (output) => (output.sound && source.audio) || (output.picture && source.video),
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

/** Play on a Playback that had no device: like a new Play, it says where it plays. A shared source waits for its chooser. */
export const resumesSomewhere = (action: Action, before: ClientSessionState | null) =>
  action.type === "pause" &&
  !action.paused &&
  before?.player.playbackId === action.playbackId &&
  before.outputs?.length === 0 &&
  !before.queue.find((entry) => entry.id === before.currentEntryId)?.liveSourceId;

/** Why a control is disabled, in one word where it can be: Core's refusal, or what the media lacks. */
type Reason = "Off" | "Private" | "Listening live" | "Can't play this" | "No picture" | "No sound";
export type Control = { enabled: boolean; reason?: Reason };
/** A channel's toggle: pressed while the device plays it here; its action turns it over, and turning off the last channel takes the device out. */
type Channel = Control & { on: boolean; action: Action };
export type Row = {
  device: DeviceSummary;
  /** Its picture and sound in this playback: in while it has either. */
  output?: Output;
  /** This device, whose own controls stay its own. */
  mine: boolean;
  /** Only what its controls don't show: "Joining", "Weak connection", "Can't play: {Core's reason}", what else it plays… */
  status: string;
  /** The status is a failure. */
  failed: boolean;
  /** Whether it plays this at all, with all it may use; off takes it out. */
  plays: Channel;
  /** What plays has a picture, and this device can show it. */
  showsPictures: boolean;
  picture: Channel;
  sound: Channel;
  /** The fader, shown while its sound is in: its volume while its sound is in, else 0. */
  level: Control & { value: number; sound: boolean };
  /** Move to this device (Core's solo): it alone keeps the playback. Absent where it would change nothing. */
  move?: Control;
  /** How many ms earlier it plays, only while its sound plays in sync with other devices. */
  sync?: { delay: number };
};
export type Picker = {
  /** A shared source waiting for receivers: "Choose where {title} plays". */
  choose?: string;
  /** Optional buffered synchronization for captured video/legacy input delivery. */
  inSync?: boolean;
  /** Every device that can receive it, so not the one that shares it: the playback's first, in the order its name
   * gives them, then this one. */
  rows: Row[];
};

/** A receiver's state as its row says it; playing says nothing, and can't play says Core's reason. */
const receiverWords: Partial<Record<ReceiverState, string>> = {
  joining: "Joining",
  behind: "Weak connection",
  stalled: "Weak connection",
  relayed: "Through Couch",
};
/** What a Device plays, for whoever would take it away. */
export const playsNow = ({ mode, status, title }: PlaybackSummary) =>
  status === "paused"
    ? "Paused"
    : ["loading", "playing"].includes(status)
      ? `${mode === "live" ? "Listening to" : "Playing"} ${title ?? "something"}`
      : "";
/** What a receiver's row says of it: nothing while it plays. */
export const receiverStatus = ({ error, state }: Pick<Output, "error" | "state">) =>
  error ? `Can't play: ${error}` : ((state && receiverWords[state]) ?? "");
const control = (reason: Reason | false | undefined): Control =>
  reason ? { enabled: false, reason } : { enabled: true };

/** The mixer for the playback `state` looks at, as seen from device `here`. */
export function picker(state: ClientSessionState, { here }: { here: string }): Picker {
  const outputs = state.outputs ?? [];
  const output = (id: string) => outputs.find((item) => item.deviceId === id);
  const playback = state.playbacks?.find((item) => item.id === state.playback);
  const source = state.liveSources?.find((item) => item.id === playback?.liveSourceId);
  // A live input without sound keeps each output's sound, as the device chose it, but plays none.
  const audioOnly = !!playback?.audioOnly,
    silent = source?.audio === false;
  const sharingOf = (id: string) => state.devices?.find((device) => device.id === id)?.sharing;
  // Only the Couch computer moves somebody else's device out of a Live.
  const isHost = state.devices?.find((device) => device.id === here)?.host === true;
  // Move here is exclusive, so another device's private output in this playback, or a held publisher's
  // that returns after its source, makes it unavailable.
  const privately = [...outputs, ...(playback?.held ? [playback.held] : [])].filter(
    (item) =>
      item.deviceId !== here &&
      ((item.picture && sharingOf(item.deviceId)?.video !== true) ||
        (item.sound && sharingOf(item.deviceId)?.audio !== true)),
  );
  const waiting = !!source && !outputs.length;
  // In the order of the group's name, then this one, then the others.
  const named = placeOf(state, { outputs }, here);
  const rank = (id: string) =>
    output(id)
      ? named.includes(id)
        ? named.indexOf(id)
        : named.length
      : outputs.length + (id === here ? 0 : 1);
  // The one that shares controls its capture and never plays it, except a Live audio input (docs/live-inputs.md).
  const devices = (state.devices ?? [])
    .filter((device) => !source || heldOutOf(source) !== device.id)
    .sort((a, b) => rank(a.id) - rank(b.id));
  const title = state.queue.find((entry) => entry.id === state.currentEntryId)?.title;
  const rows = devices.map((device): Row => {
    const current = output(device.id);
    // Ownership permits local controls even while viewing another playback.
    const mine = device.id === here;
    const speakers = mine || device.sharing?.audio === true,
      screen = mine || device.sharing?.video === true;
    const audio = !silent && speakers,
      video = screen && !audioOnly;
    // An mpv channel plays only on the server's own Device, its one output.
    const hostOnly = !!playback?.hostOnly && !current;
    // A held publisher's output is its place in that playback, here or elsewhere, as Core's replacement check counts it.
    const occupied =
        served(state, device.id) ??
        state.playbacks?.find((item) => item.held?.deviceId === device.id),
      channel = occupied?.outputs.find((item) => item.deviceId === device.id) ?? occupied?.held;
    const privateOutput =
      (!!channel?.picture && device.sharing?.video !== true) ||
      (!!channel?.sound && device.sharing?.audio !== true);
    // Moving a device from another playback would replace its private channel there.
    const elsewhere = !!occupied && occupied.id !== state.playback,
      listening = elsewhere && !mine && occupied.mode === "live" && "Listening live",
      moved =
        (elsewhere && privateOutput && !mine && "Private") || (listening && !isHost && listening);
    const offline = !device.online && "Off",
      lock = offline || (hostOnly && "Can't play this");
    // A channel the media lacks plays nothing, so its toggle isn't pressed.
    const pictureOn = !!current?.picture && !audioOnly,
      soundOn = !!current?.sound && !silent;
    // Turning off its last channel takes it out: each channel it plays here goes, so each needs its consent.
    const leave: Action = {
      type: "output",
      deviceId: device.id,
      ...(current?.picture ? { picture: false } : {}),
      ...(current?.sound ? { level: 0 } : {}),
    };
    const leaving =
      !!current && ((current.picture && !screen) || (current.sound && !speakers)) && "Private";
    const pictureReason = lock || (audioOnly && "No picture") || (!screen && "Private") || moved;
    const soundReason = lock || (silent && "No sound") || (!speakers && "Private") || moved;
    const picture: Channel = pictureOn
      ? {
          on: true,
          ...control(pictureReason || (!soundOn && leaving)),
          action: soundOn ? { type: "output", deviceId: device.id, picture: false } : leave,
        }
      : {
          on: false,
          ...control(pictureReason),
          action: { type: "output", deviceId: device.id, picture: true },
        };
    // Sound joins at the device's own level; a level of 0 would leave it out. While what plays has no picture (a
    // station), its Picture key can't be pressed, so a device that lends its screen joins with it, as Play on
    // starts one: a video played next shows there.
    const withScreen = audioOnly && screen && !current?.picture;
    const sound: Channel = soundOn
      ? {
          on: true,
          ...control(soundReason || (!pictureOn && leaving)),
          action: pictureOn ? { type: "output", deviceId: device.id, level: 0 } : leave,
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
    // Move here changes nothing for the only output, unless a held publisher would return after its source.
    const alone =
      outputs.length > 0 && outputs.every((item) => item.deviceId === device.id) && !playback?.held;
    const busy =
      elsewhere && occupied.outputs.some((item) => item.deviceId === device.id)
        ? occupied
        : undefined;
    // Private only where consent leaves you nothing to change on it.
    const locked =
      !picture.enabled &&
      !sound.enabled &&
      (picture.reason === "Private" || sound.reason === "Private") &&
      "Private";
    const status =
      lock || (current && receiverStatus(current)) || locked || (busy ? playsNow(busy) : "");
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
      level: { value: soundOn ? device.volume : 0, sound: soundOn, ...control(soundReason) },
      move: alone
        ? undefined
        : control(
            lock ||
              moved ||
              (((!audio && !video) ||
                (privateOutput && !mine) ||
                privately.some((item) => item.deviceId !== device.id)) &&
                "Private"),
          ),
      sync:
        audio && current?.sound && current.delayActive ? { delay: current.delay ?? 0 } : undefined,
    };
  });
  return {
    choose: waiting ? `Choose where ${title ?? "it"} plays` : undefined,
    // PCM audio always plays in step; this choice remains for captured A/V.
    inSync:
      source &&
      !(source.audioDelivery === "pcm" && !source.video) &&
      (outputs.length > 1 || playback?.inSync)
        ? !!playback?.inSync
        : undefined,
    rows,
  };
}

/**
 * What a row's switch or Sound sends: Core's level leaves a device's Mute as it is, so one muted elsewhere unmutes as
 * its sound comes in.
 */
export const soundActions = (row: Row, action: Action): Action[] =>
  row.device.muted && action.type === "output" && !!action.level
    ? [action, { type: "mute", deviceId: row.device.id, muted: false }]
    : [action];

/**
 * What a row's slider ends with. At 0 the device is only silent: its sound stays in, so the slider stays, as it does for
 * the volume of all. Its Sound sign takes the sound out (Core's level of 0).
 */
export const volumeAction = ({ device }: Row, volume: number): Action =>
  volume
    ? { type: "output", deviceId: device.id, level: volume }
    : { type: "volume", deviceId: device.id, volume };

/** Whether the browser that plays it alone keeps the sound from Bass, Treble, the compressor and FX. A group's can't. */
export const cantMix = (state: ClientSessionState) =>
  !!state.player.cantMix &&
  state.playbacks?.find((playback) => playback.id === state.playback)?.delivery === "direct";

/** Why a device's Bass and Treble do nothing in what it plays now. Core keeps them, also for one that is off. */
export function noTone(state: ClientSessionState, id: string) {
  const playing = served(state, id);
  const why =
    playing?.mode === "live"
      ? "in a Live"
      : // Straight from the one that shares it; in sync, or only sound, it goes through Couch.
        playing?.delivery === "webrtc"
        ? "with a shared screen or sound"
        : playing && playing.id === state.playback && cantMix(state)
          ? "in this device's browser with what plays now"
          : undefined;
  return why && `Bass and Treble don't work ${why}. What you set stays.`;
}

/** The summary's counts and the filters they become, in the order the summary says them. */
export type Filter = "picture" | "sound" | "sync" | "behind" | "error" | "offline";
const filterLabels: Record<Filter, string> = {
  picture: "Picture",
  sound: "Sound",
  sync: "In sync",
  behind: "Weak connection",
  error: "Can't play",
  offline: "Off",
};
const filtersOf = (row: Row): Filter[] => [
  ...(row.picture.on ? ["picture" as const] : []),
  ...(row.level.sound ? ["sound" as const] : []),
  ...(row.output?.delayActive ? ["sync" as const] : []),
  ...(row.output?.state === "behind" || row.output?.state === "stalled" ? ["behind" as const] : []),
  ...(row.output?.error || row.output?.state === "cant-play" ? ["error" as const] : []),
  ...(!row.device.online ? ["offline" as const] : []),
];
/** Each count over every device, zeros left out: Picture 2, Sound 3, Off 1. */
export const counts = (rows: Row[]) =>
  (Object.keys(filterLabels) as Filter[])
    .map((filter) => ({
      filter,
      label: filterLabels[filter],
      count: rows.filter((row) => filtersOf(row).includes(filter)).length,
    }))
    .filter((item) => item.count > 0);

/** The order rows keep while the panel is open: the playback's devices, then the rest. */
export type Order = { playing: string[]; rest: string[] };
export const orderOf = (rows: Row[]): Order => ({
  playing: rows.filter((row) => row.output).map((row) => row.device.id),
  rest: rows.filter((row) => !row.output).map((row) => row.device.id),
});
/** Past this many rows the summary filters and a search field appears. */
export const crowded = 8;

/**
 * The panel's rows: in `order` (taken when it opened, so nothing jumps while you use it; new devices append), then
 * filtered without reordering. Offline devices out of the playback fold into one line; one in it keeps its row.
 */
export function arrange(
  rows: Row[],
  order: Order = orderOf(rows),
  filter: Filter | null = null,
  query = "",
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
  const playing = pick([...order.playing, ...fresh.playing]).filter((row) => !folded(row));
  const rest = pick([...order.rest, ...fresh.rest]).filter((row) => !folded(row));
  return {
    playing: playing.filter(shown),
    rest: rest.filter(shown),
    offline: all.filter(folded).filter(shown),
    listed: playing.length + rest.length,
  };
}

/**
 * This device while it isn't in it: Play here too joins, Sound here brings only the sound and takes it from the others,
 * whose pictures stay, Move here takes it all. Sound here only for something with a picture that others hear now; it's one
 * arrangement, so it happens whole or not at all.
 */
export function hereToo(rows: Row[]) {
  const mine = rows.find((row) => row.mine);
  if (!mine || mine.output) return null;
  const { device } = mine,
    others = rows.filter((row) => row.output);
  const heard = others.filter((row) => row.sound.on && row.device.online);
  const kept = heard.find((row) => !row.sound.enabled);
  // One that's off leaves with the rest, or it would sound again once it's back, unless it is its owner's own.
  const leaves = ({ device: { online, sharing }, output }: Row) =>
    !online && (!output?.picture || !!sharing?.video) && (!output?.sound || !!sharing?.audio);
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
    // First its own level, which touches nobody else.
    ...(device.muted ? [{ type: "mute", muted: false, deviceId: device.id } as const] : []),
    ...(device.volume ? [] : [{ type: "volume", volume: 50, deviceId: device.id } as const]),
    { type: "arrange", outputs },
  ];
  return {
    mine,
    sound: mine.showsPictures &&
      heard.length > 0 && { ...control(mine.sound.reason ?? kept?.sound.reason), actions },
  };
}

/** Play on's targets: this device first, then the other online devices that share; none while this is the only one. */
export function playOnTargets(state: State, here: string) {
  const online = (state?.devices ?? [])
    .filter(
      (device) =>
        device.online && (device.id === here || device.sharing?.audio || device.sharing?.video),
    )
    .sort((a, b) => Number(b.id === here) - Number(a.id === here));
  // With only this Device online, Play on would repeat Play.
  return online.length > 1 ? online : [];
}

/**
 * Whether the mixer chooses where Play goes: nothing plays, or what waits lost its last device, and Play goes on with it
 * there. A share asks where it plays instead, and on a TV what waits goes on on that TV. What was stopped keeps its
 * devices for its Undo, but plays no more.
 */
export function choosesPlace(state: ClientSessionState, isTv: boolean) {
  const waiting = state.queue.find((entry) => entry.id === state.currentEntryId);
  return !waiting || (!state.outputs?.length && !waiting.liveSourceId && !isTv);
}

/**
 * What takes this device out of what plays, and what brings it back, while another that's on plays along with it. The
 * window goes on looking at it, as after the device's own switch. No way back where all the others are private: once out,
 * this device has no say there.
 */
export function stopsHere(
  {
    playback,
    outputs = [],
    devices = [],
  }: Pick<ClientSessionState, "playback" | "outputs" | "devices">,
  here: string,
): { stop: Action; undo?: Action[] } | null {
  const own = outputs.find((output) => output.deviceId === here);
  const others = outputs.flatMap((output) => {
    const device = devices.find((item) => item.id === output.deviceId);
    return device && device.id !== here ? [{ ...output, device }] : [];
  });
  if (!playback || !own || !others.some(({ device }) => device.online)) return null;
  const output = { type: "output", playbackId: playback, deviceId: here } as const,
    volume = devices.find((device) => device.id === here)?.volume ?? 50;
  const mayReturn = others.some(
    ({ picture, sound, device: { sharing } }) =>
      (!picture || !!sharing?.video) && (!sound || !!sharing?.audio),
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
            // A level of 0 would leave the sound out, so a device that was turned down gets its volume after it.
            ...(own.sound ? { level: volume || 1 } : {}),
          },
          ...(own.sound && !volume ? [{ type: "volume", volume, deviceId: here } as const] : []),
        ]
      : undefined,
  };
}
