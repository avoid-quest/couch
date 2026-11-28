import { AppWindow, Cable, Monitor, Volume2, type LucideIcon } from "lucide-react";
import type { ClientSessionState } from "@/session/session";
import type { LiveRoute } from "@/session/live-route";
import type { CaptureKind, CaptureSource } from "../../../shared/capture";
import {
  defaultLiveFrameRate,
  type LiveSelection,
  type LiveSource,
  type LiveVideoFrameRate,
  type LiveVideoQuality,
} from "../../../shared/live-input";
import type { DeviceSummary, PlaybackSummary, ReceiverState } from "../../../shared/protocol";

// Sources and their capture variants (docs/live-inputs.md). The dialog offers source choices first. On the Couch
// computer an audio input is always Live, and System audio can be. The capsule also uses the variant to describe a running share.
export type ShareKind = {
  id: string;
  label: string;
  description: string;
  icon: LucideIcon;
  capture: CaptureKind;
  /** It shares a picture, chosen from the desktop app's screens or windows; a browser's own picker opens on that surface. */
  pictures?: CaptureSource["kind"];
  /** It chooses an audio input: a microphone or an audio interface. */
  inputs?: boolean;
  intent?: "live";
};

export const shareKinds: ShareKind[] = [
  {
    id: "screen",
    label: "Screen",
    description: "Share an entire display.",
    icon: Monitor,
    capture: "screen",
    pictures: "screen",
  },
  {
    id: "window",
    label: "Window",
    description: "Share one app window.",
    icon: AppWindow,
    capture: "screen",
    pictures: "window",
  },
  {
    id: "sound",
    label: "System audio",
    description: "Share this computer's sound without video.",
    icon: Volume2,
    capture: "system-audio",
  },
  {
    id: "microphone",
    label: "Audio input",
    description: "Share a microphone, line input or audio interface.",
    icon: Cable,
    capture: "microphone",
    inputs: true,
  },
  {
    id: "live-audio",
    label: "Live audio",
    description: "Share a microphone, line input or audio interface.",
    icon: Cable,
    capture: "microphone",
    inputs: true,
    intent: "live",
  },
  {
    id: "live-sound",
    label: "System audio",
    description: "Share this computer's sound without video.",
    icon: Volume2,
    capture: "system-audio",
    intent: "live",
  },
];

/** The kind a running share was started as, by how it captures. */
export const shareKindOf = (
  capture: CaptureKind,
  surface?: LiveSelection["surface"],
  intent?: "relaxed" | "live",
) =>
  intent === "live"
    ? (shareKinds.find((kind) => kind.intent === "live" && kind.capture === capture) ??
      shareKinds.find((kind) => kind.intent === "live")!)
    : (shareKinds.find(
        (kind) =>
          !kind.intent &&
          kind.capture === capture &&
          (!kind.pictures || kind.pictures === (surface === "window" ? "window" : "screen")),
      ) ?? shareKinds[0]!);

/** What a running share sends, for "Sharing screen". */
export const sharedWhat = (source: LiveSource) =>
  source.intent === "live"
    ? "live audio"
    : source.kind === "system-audio"
      ? "system audio"
      : source.kind === "screen"
        ? "screen"
        : "an audio input";

export const qualityLabels: Record<LiveVideoQuality, string> = {
  "720p": "720p, less bandwidth",
  "1080p": "1080p, balanced",
  original: "Original resolution",
};
// The most frames a second the picture asks for; the screen and the encoder may give fewer.
export const frameRateLabels: Record<LiveVideoFrameRate, string> = {
  30: "30 FPS",
  60: "60 FPS",
  120: "120 FPS",
};

/** Why this browser can't share a kind, in today's words; nothing when it can. */
export function unavailable(kind: ShareKind, browser: { media: boolean; display: boolean }) {
  if (!browser.media) return "Open Couch over HTTPS or on localhost to share this device.";
  if (kind.capture !== "microphone" && !browser.display)
    return "This browser can share audio inputs. Use the desktop app to share a screen or system audio.";
}

/**
 * The capture a choice asks for. In the desktop app a picture is the chosen screen or window, and System audio takes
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
    ...(kind.intent ? { intent: kind.intent } : {}),
    ...(kind.capture !== "microphone" && source ? { sourceId: source.id } : {}),
    ...(kind.pictures
      ? {
          videoQuality: choice.quality,
          videoFrameRate: choice.frameRate ?? defaultLiveFrameRate,
          includeAudio: choice.sound,
          surface: kind.pictures === "screen" ? ("monitor" as const) : ("window" as const),
          ...(kind.pictures === "window" && source ? { windowName: source.name } : {}),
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
  // A channel the capture lacks plays nothing there, as Where it plays counts it.
  const source = state?.liveSources?.find((item) => item.id === sourceId);
  for (const playback of state?.playbacks ?? [])
    if (playback.liveSourceId === sourceId)
      for (const output of playback.outputs) {
        const device = state?.devices?.find((item) => item.id === output.deviceId);
        const picture = output.picture && source?.video !== false,
          sound = output.sound && source?.audio !== false;
        // An offline device keeps its output in the playback (Where it plays says Offline) but watches nothing.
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

/** A receiver that can't play, or plays behind or stalled: what "3 with trouble" counts. */
const troubled = (viewer: Viewer) =>
  !!viewer.error ||
  viewer.state === "cant-play" ||
  viewer.state === "behind" ||
  viewer.state === "stalled";
/** Live audio's count in words: "10 listening", "10 listening, 3 with trouble". */
export function listeningWords(viewers: Viewer[]) {
  const trouble = viewers.filter(troubled).length;
  return `${viewers.length} listening${trouble ? `, ${trouble} with trouble` : ""}`;
}

const receiverWords: Partial<Record<ReceiverState, string>> = {
  joining: "joining",
  behind: "behind",
  stalled: "stalled",
  relayed: "through Couch",
};
/**
 * What a viewer's row says under its name: its channels and its route on the sharer's own panel, where every row names
 * it (docs/live-inputs.md); its state and Core's reason it can't play, as Where it plays says them.
 */
export function viewerLine(viewer: Viewer, route: LiveRoute | undefined) {
  if (viewer.error) return viewer.error;
  const channels =
    viewer.picture && viewer.sound ? "Picture and sound" : viewer.picture ? "Picture" : "Sound";
  const state = viewer.state && receiverWords[viewer.state];
  if (state) return `${channels}, ${state}`;
  // Core's delivery wins over absent or stale WebRTC candidate statistics.
  if (viewer.delivery === "scheduled")
    return viewer.sound && viewer.state === "playing" ? `${channels}, in sync` : channels;
  if (viewer.delivery && viewer.delivery !== "webrtc") return channels;
  return route ? `${channels}, ${route === "relay" ? "through the relay" : "direct"}` : channels;
}
