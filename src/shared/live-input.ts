import type { CaptureKind, NativeChannelMap } from "./capture";

export const AIRPLAY_PUBLISHER = "airplay";
export type LiveMetadata = { title?: string; description?: string };
export type LiveSource = {
  id: string;
  deviceId: string;
  name: string;
  kind: CaptureKind | "airplay";
  audio: boolean;
  video: boolean;
  intent?: "relaxed" | "live";
  audioDelivery?: "pcm";
  senderTimed?: boolean;
  startedAt?: number;
  metadata?: LiveMetadata;
};
const kindNames: Partial<Record<LiveSource["kind"], string>> = {
  screen: "Screen",
  "system-audio": "Computer's sound",
  microphone: "Audio input",
};
export const liveTitle = (source: LiveSource) =>
  source.metadata?.title || (kindNames[source.kind] ?? source.name);
export const heldOutOf = (source: LiveSource) =>
  source.intent === "live" && source.kind === "microphone"
    ? undefined
    : source.deviceId;
export type LiveVideoQuality = "720p" | "1080p" | "original";
export type LiveVideoFrameRate = 30 | 60 | 120;
export const defaultLiveFrameRate: LiveVideoFrameRate = 60;
export type LiveSelection = {
  kind: CaptureKind;
  sourceId?: string;
  audioDeviceId?: string;
  nativeChannelMap?: NativeChannelMap;
  videoQuality?: LiveVideoQuality;
  videoFrameRate?: LiveVideoFrameRate;
  includeAudio?: boolean;
  surface?: "monitor" | "window";
  intent?: "relaxed" | "live";
  metadata?: LiveMetadata;
};

export type LivePeer = {
  peerId: string;
  deviceId: string;
  picture: boolean;
  sound: boolean;
};
type LiveSignal = {
  description?: { type: "offer" | "answer"; sdp: string };
  candidate?: {
    candidate: string;
    sdpMid?: string | null;
    sdpMLineIndex?: number | null;
    usernameFragment?: string | null;
  } | null;
};
export type LiveSignalMessage = {
  type: "liveSignal";
  peerId: string;
  signal: LiveSignal;
};
export type LiveFailedMessage = {
  type: "liveFailed";
  peerId: string;
  error: string;
};
export type LiveUploadFailedMessage = {
  type: "liveUploadFailed";
  sourceId: string;
  uploadId: string;
  error: string;
};
