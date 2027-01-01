import {
  AppWindow,
  Cable,
  Monitor,
  Volume2,
  type LucideIcon,
} from "lucide-react";

import { inOrder } from "@/in-order";
import { metaLine } from "@/media-caption";
import { deviceId } from "@/session/device-id";
import type { LiveSharing } from "@/session/live";
import type { LiveRoute } from "@/session/live-route";
import type { ClientSessionState } from "@/session/session";
import {
  picker,
  receiverStatus,
  soundActions,
  type Row,
} from "@/session/where-it-plays";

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

export type ShareKind = {
  id: string;
  label: string;
  help?: string;
  live?: string;
  icon: LucideIcon;
  capture: CaptureKind;
  pictures?: CaptureSource["kind"];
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
  {
    id: "window",
    label: "Window",
    icon: AppWindow,
    capture: "screen",
    pictures: "window",
  },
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

const pickedSurface = ({
  stream,
  surface,
}: Pick<LiveSharing, "stream" | "surface">) =>
  stream.getVideoTracks()[0]?.getSettings().displaySurface ?? surface;
export const surfaceName = (
  sharing: Pick<LiveSharing, "stream" | "surface">
) => {
  const surface = pickedSurface(sharing);
  return surface === "window"
    ? "Window"
    : surface === "browser"
      ? "Browser tab"
      : undefined;
};
export const shareTitle = (
  sharing: Pick<LiveSharing, "source" | "stream" | "surface">
) =>
  sharing.source.metadata?.title ||
  (sharing.source.kind === "screen" && surfaceName(sharing)) ||
  liveTitle(sharing.source);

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

export function unavailable(
  kind: ShareKind,
  can: { display: boolean; systemAudio: boolean }
) {
  if (kind.capture !== "microphone" && !can.display)
    return "This browser can share only an audio input. For the rest, use the Couch app on a computer.";
  if (kind.capture === "system-audio" && !can.systemAudio)
    return "This computer can't share its sound.";
}

export function selectionOf(
  kind: ShareKind,
  choice: {
    source?: CaptureSource;
    sources?: CaptureSource[];
    audioDeviceId?: string;
    quality: LiveVideoQuality;
    frameRate?: LiveVideoFrameRate;
    sound: boolean;
  }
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
          surface:
            kind.pictures === "screen"
              ? ("monitor" as const)
              : ("window" as const),
        }
      : {}),
    ...(kind.inputs &&
    choice.audioDeviceId &&
    choice.audioDeviceId !== "default"
      ? { audioDeviceId: choice.audioDeviceId }
      : {}),
  };
}

export const shareTargets = (
  state: ClientSessionState | null | undefined,
  here: string
) =>
  (state?.devices ?? []).filter(
    (device) =>
      device.id !== here &&
      device.online &&
      (device.sharing?.audio || device.sharing?.video)
  );

export const takesShare = (
  { sharing }: DeviceSummary,
  kind: Pick<ShareKind, "pictures">,
  sound: boolean
) =>
  kind.pictures
    ? !!sharing?.video || (!!sharing?.audio && sound)
    : !!sharing?.audio;

export const playsThere = (
  state: ClientSessionState | null | undefined,
  id: string
) =>
  state?.playbacks?.find(
    (playback) =>
      playback.running &&
      playback.outputs.some((output) => output.deviceId === id)
  );

export const playThere = (
  { id, muted }: Pick<DeviceSummary, "id" | "muted">,
  source: Pick<LiveSource, "id" | "audio">
): [play: Action, ...unmute: Action[]] => [
  { type: "playLive", sourceId: source.id, deviceId: id },
  ...(muted && source.audio
    ? [{ type: "mute", deviceId: id, muted: false } as const]
    : []),
];

export async function joinHere(
  run: (action: Action) => Promise<boolean>,
  state: Pick<ClientSessionState, "devices"> | null,
  source: LiveSource
) {
  const id = deviceId();
  const isMuted = !!state?.devices?.find((device) => device.id === id)?.muted;
  const [join, ...unmute] = playThere({ id, muted: isMuted }, source);
  if (!(await run(join))) return false;
  await inOrder(unmute, run);
  return true;
}

export function firstTargets(
  state: ClientSessionState | null | undefined,
  kind: ShareKind,
  here: string
) {
  const free = shareTargets(state, here).filter(
    (device) => takesShare(device, kind, true) && !playsThere(state, device.id)
  );
  const first =
    free.find((device) => device.id === state?.playsOn?.deviceId) ??
    (kind.pictures && free.find((device) => device.tv));
  return first ? [first.id] : [];
}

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
export function viewersOf(
  state: ClientSessionState | null | undefined,
  sourceId: string
): Viewer[] {
  const viewers = new Map<string, Viewer>();
  const source = state?.liveSources?.find((item) => item.id === sourceId);
  for (const playback of state?.playbacks ?? [])
    if (playback.liveSourceId === sourceId)
      for (const output of playback.outputs) {
        const device = state?.devices?.find(
          (item) => item.id === output.deviceId
        );
        const picture = output.picture && source?.video !== false,
          sound = output.sound && source?.audio !== false;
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

export function shareRows(
  state: ClientSessionState | null,
  source: LiveSource,
  here: string
) {
  const playbacks = new Map<string, PlaybackSummary>();
  if (!state) return { rows: [], playbacks };
  const all =
    state.playbacks?.filter((item) => item.liveSourceId === source.id) ?? [];
  const pick = (playback?: PlaybackSummary) =>
    picker(
      {
        ...state,
        playback: playback?.id ?? null,
        outputs: playback?.outputs ?? [],
      },
      { here }
    );
  const main =
    all.find((item) => item.outputs.length && !item.private) ??
    all.find((item) => !item.private) ??
    all[0];
  const { rows, inSync } = pick(main);
  const sent: Pick<ShareKind, "pictures"> = {
    pictures: source.video ? "screen" : undefined,
  };
  return {
    main,
    inSync: main?.private ? undefined : inSync,
    playbacks,
    rows: rows
      .filter((row) => row.device.id !== heldOutOf(source))
      .map((row): Row => {
        const { id } = row.device;
        const own = all.find((item) =>
          item.outputs.some((output) => output.deviceId === id)
        );
        const playback = own ?? main;
        if (playback) playbacks.set(id, playback);
        if (own && own !== main)
          return pick(own).rows.find((item) => item.device.id === id) ?? row;
        const isClosed = main
          ? main.private
          : !takesShare(row.device, sent, source.audio);
        if (own || !isClosed || !row.plays.enabled) return row;
        return {
          ...row,
          status: "Private",
          plays: { ...row.plays, enabled: false, reason: "Private" },
        };
      }),
  };
}

export function switchActions(
  row: Row,
  playback: PlaybackSummary | undefined,
  source: LiveSource
): Action[] {
  const { device, plays } = row;
  if (!playback) return playThere(device, source);
  const { action } = plays;
  const actions = soundActions(
    row,
    action.type === "output" ? { ...action, playbackId: playback.id } : action
  );
  return !plays.on && !playback.outputs.length
    ? [...actions, { type: "pause", playbackId: playback.id, paused: false }]
    : actions;
}

export function viewerLine(
  viewer: Viewer,
  route: LiveRoute | undefined,
  source: Pick<LiveSource, "audio" | "video">
) {
  const status = receiverStatus(viewer);
  if (viewer.error) return status;
  const isPart =
    source.audio && source.video && viewer.picture !== viewer.sound;
  const isRelayed =
    (!viewer.delivery || viewer.delivery === "webrtc") && route === "relay";
  return metaLine(
    isPart && (viewer.picture ? "Picture only" : "Sound only"),
    status || (isRelayed && "Through the relay")
  );
}
