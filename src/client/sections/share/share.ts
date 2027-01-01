import { AppWindow, Cable, Monitor, Volume2, type LucideIcon } from "lucide-react";
import { metaLine } from "@/media-caption";
import { deviceId } from "@/session/device-id";
import type { LiveSharing } from "@/session/live";
import type { LiveRoute } from "@/session/live-route";
import type { ClientSessionState } from "@/session/session";
import { picker, receiverStatus, soundActions, type Row } from "@/session/where-it-plays";
import type { CaptureKind, CaptureSource } from "../../../shared/capture";
import {
  defaultLiveFrameRate,
  heldOutOf,
  liveTitle,
  type LiveSelection,
  type LiveSource,
  type LiveVideoFrameRate,
  type LiveVideoQuality,
} from "../../../shared/live-input";
import type {
  Action,
  DeviceSummary,
  PlaybackSummary,
  ReceiverState,
} from "../../../shared/protocol";

/** What can be shared (docs/live-inputs.md); on the Couch computer an audio input is always Live, and its sound can be. */
export type ShareKind = {
  id: string;
  label: string;
  help?: string;
  live?: string;
  icon: LucideIcon;
  capture: CaptureKind;
  /** It shares a picture, chosen from the desktop app's screens or windows; a browser's own picker opens on that surface. */
  pictures?: CaptureSource["kind"];
  /** It chooses an audio input: a microphone or an audio interface. */
  inputs?: boolean;
};

const screen: ShareKind = {
  id: "screen",
  label: "Screen",
  icon: Monitor,
  capture: "screen",
  pictures: "screen",
};
export const shareKinds: ShareKind[] = [
  screen,
  { id: "window", label: "Window", icon: AppWindow, capture: "screen", pictures: "window" },
  {
    id: "sound",
    label: "This computer's sound",
    live: "Also as Live audio",
    icon: Volume2,
    capture: "system-audio",
  },
  {
    id: "input",
    label: "Audio input",
    help: "A turntable, a mixing desk, a microphone",
    live: "Live audio: a turntable, a mixing desk, a microphone",
    icon: Cable,
    capture: "microphone",
    inputs: true,
  },
];

/** The picture that was picked: a browser's own picker offers more than the kind chosen in Couch. */
const pickedSurface = ({ stream, surface }: Pick<LiveSharing, "stream" | "surface">) =>
  stream.getVideoTracks()[0]?.getSettings().displaySurface ?? surface;
/** A running share's name for the others, where Core can't tell it from its kind. */
export const surfaceName = (sharing: Pick<LiveSharing, "stream" | "surface">) => {
  const surface = pickedSurface(sharing);
  return surface === "window" ? "Window" : surface === "browser" ? "Browser tab" : undefined;
};
/** A running share on the device that shares it, by the name every other device reads. */
export const shareTitle = (sharing: Pick<LiveSharing, "source" | "stream" | "surface">) =>
  sharing.source.metadata?.title ||
  (sharing.source.kind === "screen" && surfaceName(sharing)) ||
  liveTitle(sharing.source);

/** What a running share sends, for "Sharing screen". */
export const sharedWhat = (source: LiveSource) =>
  source.intent === "live"
    ? "live audio"
    : source.kind === "system-audio"
      ? "this computer's sound"
      : source.kind === "screen"
        ? "screen"
        : "an audio input";

export const qualityLabels: Record<LiveVideoQuality, string> = {
  "720p": "720p",
  "1080p": "1080p",
  original: "Original",
};
export const frameRates: LiveVideoFrameRate[] = [30, 60, 120];

/** Why this device can't share a kind; nothing when it can. */
export function unavailable(kind: ShareKind, can: { display: boolean; systemAudio: boolean }) {
  if (kind.capture !== "microphone" && !can.display)
    return "This browser can share only an audio input. For the rest, use the Couch app on a computer.";
  if (kind.capture === "system-audio" && !can.systemAudio)
    return "This computer can't share its sound.";
}

/**
 * The capture a choice asks for. In the desktop app a picture is the chosen screen or window, and this computer's sound takes
 * the first screen's capture for its sound, keeping the picture private; a browser opens its own picker.
 */
export function selectionOf(
  kind: ShareKind,
  choice: {
    source?: CaptureSource;
    sources?: CaptureSource[];
    audioDeviceId?: string;
    quality: LiveVideoQuality;
    frameRate?: LiveVideoFrameRate;
    sound: boolean;
  },
): LiveSelection {
  const source = kind.pictures
    ? choice.source
    : choice.sources?.find((item) => item.kind === "screen");
  return {
    kind: kind.capture,
    ...(kind.capture !== "microphone" && source ? { sourceId: source.id } : {}),
    ...(kind.pictures
      ? {
          videoQuality: choice.quality,
          videoFrameRate: choice.frameRate ?? defaultLiveFrameRate,
          includeAudio: choice.sound,
          surface: kind.pictures === "screen" ? ("monitor" as const) : ("window" as const),
        }
      : {}),
    ...(kind.inputs && choice.audioDeviceId && choice.audioDeviceId !== "default"
      ? { audioDeviceId: choice.audioDeviceId }
      : {}),
  };
}

/** Play on's devices for a share: every other online device that lets others use its screen or speakers. */
export const shareTargets = (state: ClientSessionState | null | undefined, here: string) =>
  (state?.devices ?? []).filter(
    (device) =>
      device.id !== here && device.online && (device.sharing?.audio || device.sharing?.video),
  );

/** Whether a device lets others play this there: one that keeps its screen to itself still takes a picture's sound. */
export const takesShare = (
  { sharing }: DeviceSummary,
  kind: Pick<ShareKind, "pictures">,
  sound: boolean,
) => (kind.pictures ? !!sharing?.video || (!!sharing?.audio && sound) : !!sharing?.audio);

/** What plays on a device now, for whoever would take it over. */
export const playsThere = (state: ClientSessionState | null | undefined, id: string) =>
  state?.playbacks?.find(
    (playback) => playback.running && playback.outputs.some((output) => output.deviceId === id),
  );

/** Plays a share on a device, heard: one muted before is unmuted, as in the mixer. */
export const playThere = (
  { id, muted }: Pick<DeviceSummary, "id" | "muted">,
  source: Pick<LiveSource, "id" | "audio">,
): [play: Action, ...unmute: Action[]] => [
  { type: "playLive", sourceId: source.id, deviceId: id },
  ...(muted && source.audio ? [{ type: "mute", deviceId: id, muted: false } as const] : []),
];

/** Joins a Live on this device, heard: whoever presses Join wants to hear it. Whether Core let it in. */
export async function joinHere(
  run: (action: Action) => Promise<boolean>,
  state: Pick<ClientSessionState, "devices"> | null,
  source: LiveSource,
) {
  const id = deviceId();
  const isMuted = !!state?.devices?.find((device) => device.id === id)?.muted;
  const [join, ...unmute] = playThere({ id, muted: isMuted }, source);
  if (!(await run(join))) return false;
  for (const action of unmute) await run(action);
  return true;
}

/**
 * Where a share plays unless somebody chooses: where Play goes, else a picture on a TV. Never where something plays
 * already: that is somebody's evening, and theirs to take.
 */
export function firstTargets(
  state: ClientSessionState | null | undefined,
  kind: ShareKind,
  here: string,
) {
  const free = shareTargets(state, here).filter(
    (device) => takesShare(device, kind, true) && !playsThere(state, device.id),
  );
  const first =
    free.find((device) => device.id === state?.playsOn?.deviceId) ??
    (kind.pictures && free.find((device) => device.tv));
  return first ? [first.id] : [];
}

/** A device watching or hearing this device's share, and how it gets it. */
export type Viewer = {
  device: DeviceSummary;
  playbackId: string;
  picture: boolean;
  sound: boolean;
  playing: boolean;
  state?: ReceiverState;
  delivery?: PlaybackSummary["delivery"];
  error?: string;
};
/** Every online device the share plays on, in each playback that plays it; only a Live audio input plays on its publisher (docs/live-inputs.md). */
export function viewersOf(
  state: ClientSessionState | null | undefined,
  sourceId: string,
): Viewer[] {
  const viewers = new Map<string, Viewer>();
  // A channel the capture lacks plays nothing there, as the mixer counts it.
  const source = state?.liveSources?.find((item) => item.id === sourceId);
  for (const playback of state?.playbacks ?? [])
    if (playback.liveSourceId === sourceId)
      for (const output of playback.outputs) {
        const device = state?.devices?.find((item) => item.id === output.deviceId);
        const picture = output.picture && source?.video !== false,
          sound = output.sound && source?.audio !== false;
        // An offline device keeps its output in the playback (the mixer says Off) but watches nothing.
        if (device?.online && (picture || sound))
          viewers.set(device.id, {
            device,
            playbackId: playback.id,
            picture,
            sound,
            playing: playback.status === "playing",
            state: output.state,
            delivery: playback.delivery,
            error: output.error,
          });
      }
  return [...viewers.values()];
}

/**
 * The mixer's rows for a share, whatever this window looks at, and the Playback each belongs to. A share can play in
 * several: a device is on in the one that plays there, and joins the first.
 */
export function shareRows(state: ClientSessionState | null, source: LiveSource, here: string) {
  const playbacks = new Map<string, PlaybackSummary>();
  if (!state) return { rows: [], playbacks };
  const all = state.playbacks?.filter((item) => item.liveSourceId === source.id) ?? [];
  const pick = (playback?: PlaybackSummary) =>
    picker(
      { ...state, playback: playback?.id ?? null, outputs: playback?.outputs ?? [] },
      { here },
    );
  const main =
    all.find((item) => item.outputs.length && !item.private) ??
    // One whose last device left still takes the next; only where there is none do the switches rest.
    all.find((item) => !item.private) ??
    all[0];
  const { rows, inSync } = pick(main);
  const sent: Pick<ShareKind, "pictures"> = { pictures: source.video ? "screen" : undefined };
  return {
    main,
    // Who may not control a private one can't change how it plays either.
    inSync: main?.private ? undefined : inSync,
    playbacks,
    rows: rows
      .filter((row) => row.device.id !== heldOutOf(source))
      .map((row): Row => {
        const { id } = row.device;
        const own = all.find((item) => item.outputs.some((output) => output.deviceId === id));
        const playback = own ?? main;
        if (playback) playbacks.set(id, playback);
        if (own && own !== main) return pick(own).rows.find((item) => item.device.id === id) ?? row;
        // Without a Playback the rules can't know what the share sends, so a speaker would be offered a silent screen.
        const isClosed = main ? main.private : !takesShare(row.device, sent, source.audio);
        if (own || !isClosed || !row.plays.enabled) return row;
        return {
          ...row,
          status: "Private",
          plays: { ...row.plays, enabled: false, reason: "Private" },
        };
      }),
  };
}

/** What a device's switch sends. */
export function switchActions(
  row: Row,
  playback: PlaybackSummary | undefined,
  source: LiveSource,
): Action[] {
  const { device, plays } = row;
  if (!playback) return playThere(device, source);
  const { action } = plays;
  const actions = soundActions(
    row,
    action.type === "output" ? { ...action, playbackId: playback.id } : action,
  );
  // Core paused it when its last device left, and the next one would see that picture stand.
  return !plays.on && !playback.outputs.length
    ? [...actions, { type: "pause", playbackId: playback.id, paused: false }]
    : actions;
}

/** What isn't as usual where a device plays this: which part of it, how it gets there, or what is wrong. */
export function viewerLine(
  viewer: Viewer,
  route: LiveRoute | undefined,
  source: Pick<LiveSource, "audio" | "video">,
) {
  const status = receiverStatus(viewer);
  if (viewer.error) return status;
  const isPart = source.audio && source.video && viewer.picture !== viewer.sound;
  // Core's delivery wins over absent or stale WebRTC candidate statistics.
  const isRelayed = (!viewer.delivery || viewer.delivery === "webrtc") && route === "relay";
  return metaLine(
    isPart && (viewer.picture ? "Picture only" : "Sound only"),
    status || (isRelayed && "Through the relay"),
  );
}
