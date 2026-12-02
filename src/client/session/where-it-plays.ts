import type { ClientSessionState } from "./session";
import type { Action, DeviceSummary, Output, PlayOn, ReceiverState } from "../../shared/protocol";
import { heldOutOf } from "../../shared/live-input";
import { formatClock } from "../time-format";

// Where it plays' rules, without React: which devices the picker lists and in what
// order, what each row says, which controls it offers, and when the chooser opens. Core decides; these rules
// offer only what Core would accept, so a control is never enabled for a change Core refuses.

type State = ClientSessionState | null | undefined;
const served = (state: State, id: string) =>
  state?.playbacks?.find((playback) => playback.outputs.some((output) => output.deviceId === id));

/** A request to choose where a shared source plays: its playback and Core's count of requests. */
export const chooserRequest = (state: ClientSessionState) => {
  const playback = state.playbacks?.find((item) => item.id === state.playback);
  return playback?.choosing ? `${playback.id}:${playback.choosing}` : null;
};
/** Where it plays opens for each new request and otherwise stays as the user left it. */
export const reopens = (dismissed: string | null, request: string | null) =>
  !!request && request !== dismissed;
/** The request a window's Where it plays answers: Core's, else this window's own while it views that playback. */
export const chooserFor = (
  request: string | null,
  playback: string | null,
  requested: string | null | undefined,
) => request ?? (playback && requested?.startsWith(`${playback}:`) ? requested : null);
/**
 * Play on a source's publisher, explicit or as primary Play's destination, while the source already plays:
 * Core keeps that playback, and only the requesting window opens its Where it plays. A waiting one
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
    heldOutOf(source) === (action.deviceId ?? before?.controlling)
  );
};

/** Why a control is disabled, in one word where it can be: Core's refusal, or what the media lacks. */
type Reason =
  | "Offline"
  | "Private"
  | "Not lent"
  | "Sharing this source"
  | "Can't play this channel"
  | "No picture"
  | "No sound";
export type Control = { enabled: boolean; reason?: Reason };
/** A channel's toggle: pressed while the device plays it here; its action turns it over, and turning off the last channel takes the device out. */
type Channel = Control & { on: boolean; action: Action };
export type Row = {
  device: DeviceSummary;
  /** Its picture and sound in this playback: in while it has either. */
  output?: Output;
  /** This device, whose own controls stay its own. */
  mine: boolean;
  /** Only what matters: "This device", then an exception ("Joining", "Behind", Core's reason it can't play, "Muted"…). */
  status: string;
  /** The status is a failure, said in destructive red. */
  failed: boolean;
  picture: Channel;
  sound: Channel;
  /** The fader, shown while its sound is in: its volume while its sound is in, else 0. */
  level: Control & { value: number; sound: boolean };
  /**
   * Move here (Core's solo): it alone keeps the playback. Absent where it would change nothing. `by` names the device
   * whose private output in this playback keeps it from moving.
   */
  move?: Control & { by?: string };
  /** Sync … ms earlier, only while its sound plays in sync with other devices. */
  sync?: { delay: number };
  /** When it started joining, while it joins (noteJoining). */
  joining?: number;
};
export type Picker = {
  /** A shared source waiting for receivers: "Choose where {title} plays". */
  choose?: string;
  /** Optional buffered synchronization for captured video/legacy input delivery. */
  inSync?: boolean;
  /** Every device, the playback's first. */
  rows: Row[];
};

/** A receiver's state as its row says it; playing says nothing, and can't play says Core's reason. */
const receiverWords: Partial<Record<ReceiverState, string>> = {
  joining: "Joining",
  behind: "Behind",
  stalled: "Stalled",
  relayed: "Through Couch",
};
const control = (reason: Reason | false | undefined): Control =>
  reason ? { enabled: false, reason } : { enabled: true };

const lent = ({ sharing }: DeviceSummary) =>
  sharing?.video
    ? sharing.audio
      ? "Screen and speakers"
      : "Screen only"
    : sharing?.audio
      ? "Speakers only"
      : "Lends nothing";
const pairedDay = (at: number) =>
  new Date(at).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(new Date(at).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
  });
const pairedAt = [
  (at: number) => `Paired ${pairedDay(at)}`,
  (at: number) => `Paired ${pairedDay(at)}, ${formatClock(at)}`,
  (at: number) =>
    `Paired ${pairedDay(at)}, ${new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })}`,
];
const ordinals = ["first", "second", "third", "fourth", "fifth"];
/**
 * What tells an online device from another online one of the same name (two "iPhone"): what it lends where theirs
 * differs, else when it was paired, to the minute or the second where that alone tells them apart, else the order
 * they were paired in. Nothing for a name of its own.
 */
export function twinNote(device: DeviceSummary, devices: DeviceSummary[] = []) {
  const twins = devices.filter(
    (other) => other.id !== device.id && other.online && other.name === device.name,
  );
  if (!device.online || !twins.length) return "";
  if (twins.every((other) => lent(other) !== lent(device))) return lent(device);
  const at = device.paired;
  if (!at) return "";
  const said = pairedAt.find((say) =>
    twins.every((other) => !other.paired || say(other.paired) !== say(at)),
  );
  if (said) return said(at);
  // Paired in the same second (a script): their order, earliest first.
  const order = [device, ...twins]
    .filter((item) => item.paired)
    .sort((a, b) => a.paired! - b.paired! || a.id.localeCompare(b.id))
    .indexOf(device);
  return `Paired ${ordinals[order] ?? `number ${order + 1}`}, ${pairedDay(at)}, ${formatClock(at)}`;
}

/** A device's name with what tells it from another of the same name: "Kitchen speaker (paired 28 Nov, 18:01)". */
export const twinName = (device: DeviceSummary, devices?: DeviceSummary[]) => {
  const note = twinNote(device, devices);
  return note ? `${device.name} (${note[0]!.toLowerCase()}${note.slice(1)})` : device.name;
};
/**
 * When each receiver started joining, by playback and device: noted from every state Core sends (session.ts), so a row's
 * "Not responding" survives the desk folding, a sheet closing or a popover opening.
 */
const joiningSince = new Map<string, number>();
export function noteJoining(
  state: Pick<ClientSessionState, "playbacks" | "playback" | "outputs">,
  now = Date.now(),
) {
  const joining = new Set<string>();
  const outputs = [
    ...(state.playbacks ?? []).flatMap((playback) =>
      playback.outputs.map((output) => [playback.id, output] as const),
    ),
    ...(state.outputs ?? []).map((output) => [state.playback, output] as const),
  ];
  for (const [playback, output] of outputs)
    if (output.state === "joining") joining.add(`${playback}:${output.deviceId}`);
  for (const key of joiningSince.keys()) if (!joining.has(key)) joiningSince.delete(key);
  for (const key of joining) if (!joiningSince.has(key)) joiningSince.set(key, now);
}

/** A row's status with its twin's note after it: "Joining, paired 28 Nov". */
const withNote = (status: string, note: string) =>
  status && note ? `${status}, ${note[0]!.toLowerCase()}${note.slice(1)}` : status || note;

/** Where it plays for the playback `state` looks at, as seen from device `here`. */
export function picker(state: ClientSessionState, { here }: { here: string }): Picker {
  const outputs = state.outputs ?? [];
  const output = (id: string) => outputs.find((item) => item.deviceId === id);
  const playback = state.playbacks?.find((item) => item.id === state.playback);
  const source = state.liveSources?.find((item) => item.id === playback?.liveSourceId);
  // A live input without sound keeps each output's sound, as the device chose it, but plays none.
  const audioOnly = !!playback?.audioOnly,
    silent = source?.audio === false;
  const sharingOf = (id: string) => state.devices?.find((device) => device.id === id)?.sharing;
  const nameOf = (id: string) => state.devices?.find((device) => device.id === id)?.name;
  // Move here is exclusive, so another device's private output in this playback, or a held publisher's
  // that returns after its source, makes it unavailable.
  const privately = [...outputs, ...(playback?.held ? [playback.held] : [])].filter(
    (item) =>
      item.deviceId !== here &&
      ((item.picture && sharingOf(item.deviceId)?.video !== true) ||
        (item.sound && sharingOf(item.deviceId)?.audio !== true)),
  );
  const waiting = !!source && !outputs.length;
  // Every device, once: the playback's first, then the others.
  const devices = [...(state.devices ?? [])].sort(
    (a, b) => Number(!output(a.id)) - Number(!output(b.id)),
  );
  const title = state.queue.find((entry) => entry.id === state.currentEntryId)?.title;
  const rows = devices.map((device): Row => {
    const current = output(device.id);
    // Ownership permits local controls even while viewing another playback.
    const mine = device.id === here;
    // The publisher controls its capture and never plays it, except a Live audio input (docs/live-inputs.md).
    const capturing = !!source && heldOutOf(source) === device.id;
    const speakers = mine || device.sharing?.audio === true,
      screen = mine || device.sharing?.video === true;
    const audio = !silent && !capturing && speakers,
      video = !capturing && screen && !audioOnly;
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
      moved = elsewhere && privateOutput && !mine && "Private";
    const offline = !device.online && "Offline",
      lock = offline || (hostOnly && "Can't play this channel"),
      sharing = capturing && "Sharing this source";
    // A channel the media lacks plays nothing, so its toggle isn't pressed.
    const pictureOn = !!current?.picture && !audioOnly,
      soundOn = !!current?.sound && !silent;
    const leave = leaveAction(device.id, current);
    const leaving =
      !!current && ((current.picture && !screen) || (current.sound && !speakers)) && "Private";
    const pictureReason =
      lock || sharing || (audioOnly && "No picture") || (!screen && "Private") || moved;
    const soundReason =
      lock || sharing || (silent && "No sound") || (!speakers && "Private") || moved;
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
    const withScreen = audioOnly && screen && !capturing && !current?.picture;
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
    // Move here changes nothing for the only output, unless a held publisher would return after its source.
    const alone =
      outputs.length > 0 && outputs.every((item) => item.deviceId === device.id) && !playback?.held;
    const busy =
      elsewhere &&
      occupied.outputs.some((item) => item.deviceId === device.id) &&
      occupied.status !== "idle"
        ? occupied
        : undefined;
    // Another device's private output here (or a held publisher's), which Move here would have to take out.
    const blocker = privately.find((item) => item.deviceId !== device.id),
      blocking = blocker && blocker !== playback?.held ? nameOf(blocker.deviceId) : undefined;
    // Private only where consent leaves you nothing to change on it, and only out of this playback: one in it plays it.
    const locked =
      !current &&
      !picture.enabled &&
      !sound.enabled &&
      (picture.reason === "Private" || sound.reason === "Private") &&
      "Private";
    const status =
      (current && offline) ||
      sharing ||
      (hostOnly && lock) ||
      (current?.error
        ? current.error
        : (current?.state && receiverWords[current.state]) ||
          locked ||
          (soundOn && device.muted
            ? "Muted"
            : busy
              ? `${busy.status === "paused" ? "Paused" : "Playing"} ${busy.title ?? "something else"}`
              : ""));
    return {
      device,
      output: current,
      mine,
      // What another programme it plays tells it apart already, unless its twin plays that too; else its twin's note does.
      // A failure is a sentence of its own; that this device gets its media through itself says nothing.
      status: mine
        ? current?.error ||
          ["This device", status === receiverWords.relayed ? "" : status].filter(Boolean).join(", ")
        : current?.error ||
            (busy &&
              !busy.outputs.some(
                (item) => item.deviceId !== device.id && nameOf(item.deviceId) === device.name,
              ))
          ? status
          : withNote(status, twinNote(device, state.devices)),
      failed: !!current?.error,
      picture,
      sound,
      level: { value: soundOn ? device.volume : 0, sound: soundOn, ...control(soundReason) },
      move: alone
        ? undefined
        : {
            ...control(
              lock ||
                sharing ||
                (!audio && !video && "Not lent") ||
                (((privateOutput && !mine) || !!blocker) && "Private"),
            ),
            ...(blocking ? { by: blocking } : {}),
          },
      sync:
        audio && current?.sound && current.delayActive ? { delay: current.delay ?? 0 } : undefined,
      joining:
        current?.state === "joining"
          ? (joiningSince.get(`${state.playback}:${device.id}`) ?? Date.now())
          : undefined,
    };
  });
  return {
    choose: waiting ? `Choose where ${title ?? "it"} plays` : undefined,
    // Core picks PCM audio's delivery by its receivers; this choice remains for captured A/V.
    inSync:
      source &&
      !(source.audioDelivery === "pcm" && !source.video) &&
      (outputs.length > 1 || playback?.inSync)
        ? !!playback?.inSync
        : undefined,
    rows,
  };
}

export type OutputAction = Extract<Action, { type: "output" }>;
/** Turning off a device's last channel takes it out: each channel it plays here goes, so each needs its consent. */
export const leaveAction = (deviceId: string, current: Output | undefined): OutputAction => ({
  type: "output",
  deviceId,
  ...(current?.picture ? { picture: false } : {}),
  ...(current?.sound ? { level: 0 } : {}),
});

/**
 * What a row's Sound or fader sends: Core's level leaves a device's Mute as it is, so one muted elsewhere (still "Muted")
 * unmutes as its Sound turns on or its fader moves up. The row has no Mute of its own; the Volume does.
 */
export const soundActions = (row: Row, action: Action): Action[] =>
  row.device.muted && action.type === "output" && !!action.level
    ? [action, { type: "mute", deviceId: row.device.id, muted: false }]
    : [action];

/** The summary's counts and the filters they become, in the order the summary says them. */
export type Filter = "picture" | "sound" | "sync" | "behind" | "error" | "offline";
const filterLabels: Record<Filter, string> = {
  picture: "Picture",
  sound: "Sound",
  sync: "In sync",
  behind: "Behind",
  error: "Can't play",
  offline: "Offline",
};
const filtersOf = (row: Row): Filter[] => [
  ...(row.picture.on ? ["picture" as const] : []),
  ...(row.level.sound ? ["sound" as const] : []),
  ...(row.output?.delayActive ? ["sync" as const] : []),
  ...(row.output?.state === "behind" || row.output?.state === "stalled" ? ["behind" as const] : []),
  ...(row.output?.error || row.output?.state === "cant-play" ? ["error" as const] : []),
  ...(!row.device.online ? ["offline" as const] : []),
];
/** Each count over every device, zeros left out: Picture 2 · Sound 3 · Offline 1. */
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

/** The one device sounding, while only one does and its fader moves: the Volume is its level, so its row has no fader. */
export function soleSound(rows: Row[]) {
  const sounding = rows.filter((row) => row.output && row.level.sound);
  return sounding.length === 1 && sounding[0]!.level.enabled ? sounding[0]!.device.id : null;
}

/** The folded offline line's names, each once, counted where several devices share one: "Desk, Living room TV ×4". */
export function offlineNames(rows: Pick<Row, "device">[]) {
  const named = new Map<string, number>();
  for (const row of rows) named.set(row.device.name, (named.get(row.device.name) ?? 0) + 1);
  return [...named].map(([name, count]) => (count > 1 ? `${name} ×${count}` : name)).join(", ");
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

/** The device "Playing on {name}" names after a play this window started: the target, unless it is this device. */
export const playingOn = (
  state: Pick<ClientSessionState, "devices"> | null | undefined,
  target: string | undefined,
  here: string,
) =>
  target && target !== here
    ? state?.devices?.find((device) => device.id === target)?.name
    : undefined;

/** Choose where it plays: each device's picture and sound chosen before Play on starts anything. */
export type Choice = Record<string, { picture: boolean; sound: boolean }>;
/** A device's row in Choose where it plays: the Mixer's, for a playback that hasn't started. */
export type ChoiceRow = Pick<Row, "device" | "mine" | "status"> & {
  picture: Control;
  sound: Control;
};

/**
 * The rows Choose where it plays offers, by the Mixer's rules (picker) as though nothing played there yet: a device
 * that plays something else stays choosable only where Core would let it change. Audio has no picture, a picture shared
 * without sound has no sound, and a shared source's sharer (`sharer`) never plays it. This device comes first.
 */
export function choiceRows(
  state: ClientSessionState,
  {
    here,
    audioOnly = false,
    pictureOnly = false,
    sharer,
  }: { here: string; audioOnly?: boolean; pictureOnly?: boolean; sharer?: string },
): ChoiceRow[] {
  return picker({ ...state, playback: null, outputs: [] }, { here })
    .rows.filter((row) => row.device.id !== sharer)
    .map(({ device, mine, status, picture, sound }) => ({
      device,
      mine,
      status,
      picture: audioOnly ? control("No picture") : control(picture.reason),
      sound: pictureOnly ? control("No sound") : control(sound.reason),
    }))
    .sort((a, b) => Number(b.mine) - Number(a.mine));
}

/**
 * A device that lends only the channel this media lacks, so nothing of it can play here: a speaker for a picture shared
 * without sound, a screen for radio. It folds into its own quiet line, not "Private now".
 */
export const lacksIt = ({
  device,
  picture,
  sound,
}: {
  device: DeviceSummary;
  picture: Control;
  sound: Control;
}) =>
  !picture.enabled &&
  !sound.enabled &&
  ((picture.reason === "No picture" && !!device.sharing?.video) ||
    (sound.reason === "No sound" && !!device.sharing?.audio));
/** That line's words: what those devices are, by what the media lacks. */
export const lackingLabel = (pictureOnly: boolean) =>
  pictureOnly ? "Speakers only" : "Screens only";

/** What Choose where it plays starts with: everything this device can play, as Play does. */
export const firstChoice = (rows: ChoiceRow[]): Choice =>
  Object.fromEntries(
    rows
      .filter((row) => row.mine && (row.picture.enabled || row.sound.enabled))
      .map((row) => [row.device.id, { picture: row.picture.enabled, sound: row.sound.enabled }]),
  );

/** What a choice still plays: each device's chosen channels it can play now, so one that went offline or stopped lending drops out. */
const current = (rows: ChoiceRow[], choice: Choice): Choice =>
  Object.fromEntries(
    rows.flatMap(({ device, picture, sound }) => {
      const chosen = {
        picture: !!choice[device.id]?.picture && picture.enabled,
        sound: !!choice[device.id]?.sound && sound.enabled,
      };
      return chosen.picture || chosen.sound ? [[device.id, chosen]] : [];
    }),
  );

/**
 * The Play on request for a choice: this device leads where it plays, else the first screen, else the first speaker.
 * It names every channel chosen, so Core plays exactly that, even on one device.
 */
export function playOnOf(rows: ChoiceRow[], choice: Choice): PlayOn | undefined {
  const now = current(rows, choice),
    ids = Object.keys(now),
    lead = leadOf(rows, now);
  if (!lead) return undefined;
  return { deviceId: lead, outputs: ids.map((deviceId) => ({ deviceId, ...now[deviceId]! })) };
}
const leadOf = (rows: ChoiceRow[], choice: Choice) => {
  const ids = Object.keys(choice);
  return (
    ids.find((id) => rows.find((row) => row.device.id === id)?.mine) ??
    ids.find((id) => choice[id]!.picture) ??
    ids[0]
  );
};

const names = (ids: string[], rows: ChoiceRow[]) =>
  new Intl.ListFormat("en", { type: "conjunction" }).format(
    ids.map((id) => {
      const row = rows.find((item) => item.device.id === id);
      return row?.mine ? "this device" : (row?.device.name ?? "a device");
    }),
  );

/**
 * The line beside Play: what it changes first ("Blob pauses on Kitchen laptop and waits for a device", "Blob keeps
 * playing on Living room TV"), then where it plays. A device that leaves another playback leaves it whole, picture
 * and sound. Where the lead device plays alone, Core starts the item in that playback instead, so what played stops.
 */
export function choiceSummary(state: ClientSessionState, rows: ChoiceRow[], chosen: Choice) {
  const choice = current(rows, chosen),
    ids = Object.keys(choice);
  if (!ids.length)
    return { ready: false, lines: ["Choose a screen or speakers.", "Nothing plays until Play."] };
  const pictures = ids.filter((id) => choice[id]!.picture),
    sounds = ids.filter((id) => choice[id]!.sound);
  // Where none of them can show a picture (audio), there is nothing to say apart.
  const together =
    (pictures.length === sounds.length && pictures.every((id) => sounds.includes(id))) ||
    rows.every((row) => !ids.includes(row.device.id) || !row.picture.enabled);
  const where = together
    ? `Plays on ${names(ids, rows)}.`
    : `${pictures.length ? `Picture on ${names(pictures, rows)}` : "No picture"}, ${sounds.length ? `sound on ${names(sounds, rows)}` : "no sound"}.`;
  const changes = (state.playbacks ?? []).flatMap((playback) => {
    if (playback.status === "idle") return [];
    const taken = ids.filter((id) => playback.outputs.some((output) => output.deviceId === id));
    if (!taken.length) return [];
    const title = playback.title ?? "What plays there";
    const rest = playback.outputs
      .map((output) => output.deviceId)
      .filter((id) => !taken.includes(id));
    const live =
      state.liveSources?.find((source) => source.id === playback.liveSourceId)?.intent === "live";
    // Core keeps a playback for Play on only where its lead device is all of it (hub.ts, own()).
    const replaced =
      playback.outputs.length === 1 && !playback.held && !live && taken[0] === leadOf(rows, choice);
    return rest.length
      ? [
          `${title} keeps playing on ${rest.length > 2 ? `${rest.length} other devices` : names(rest, rows)}.`,
        ]
      : replaced
        ? [`${title} stops on ${names(taken, rows)}.`]
        : [
            `${title} pauses${taken.length === 1 ? ` on ${names(taken, rows)}` : ""} and waits for a device.`,
          ];
  });
  return { ready: true, lines: changes.length ? [changes.join(" "), where] : [where] };
}
