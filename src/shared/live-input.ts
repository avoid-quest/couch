import type { CaptureKind, NativeChannelMap } from "./capture";

// Publications belong to the capturing connection and disappear when it closes. An AirPlay
// sender's belongs to Core, under AIRPLAY_PUBLISHER, which is never a Device.
export const AIRPLAY_PUBLISHER = "airplay";
export type LiveMetadata = { title?: string; description?: string };
// startedAt is Core's publication time in Unix milliseconds, independent of capture generations.
export type LiveSource = {
  id: string;
  deviceId: string;
  name: string;
  kind: CaptureKind | "airplay";
  audio: boolean;
  video: boolean;
  intent?: "relaxed" | "live";
  audioDelivery?: "pcm";
  // AirPlay that keeps the sender's timing: each sample's capture time is when the sender means it heard.
  senderTimed?: boolean;
  startedAt?: number;
  metadata?: LiveMetadata;
};
const kindNames: Partial<Record<LiveSource["kind"], string>> = {
  screen: "Screen",
  // Read on other devices too, where it isn't "this" computer's.
  "system-audio": "Computer's sound",
  microphone: "Audio input",
};
/** What a share is called on every device: by its title, else by what it is. Whose it is stands beside it. */
export const liveTitle = (source: LiveSource) =>
  source.metadata?.title || (kindNames[source.kind] ?? source.name);
/**
 * The device held out of its own source: the publisher, which never sees or hears its share echoed back. A Live
 * audio input has none, so the Couch computer's own outputs can play it like any other device's.
 */
export const heldOutOf = (source: LiveSource) =>
  source.intent === "live" && source.kind === "microphone" ? undefined : source.deviceId;
export type LiveVideoQuality = "720p" | "1080p" | "original";
export type LiveVideoFrameRate = 30 | 60 | 120;
export const defaultLiveFrameRate: LiveVideoFrameRate = 60;
// surface: the browser picker's first offer (a screen or a window).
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

export type LivePeer = { peerId: string; deviceId: string; picture: boolean; sound: boolean };
type LiveSignal = {
  description?: { type: "offer" | "answer"; sdp: string };
  candidate?: {
    candidate: string;
    sdpMid?: string | null;
    sdpMLineIndex?: number | null;
    usernameFragment?: string | null;
  } | null;
};
export type LiveSignalMessage = { type: "liveSignal"; peerId: string; signal: LiveSignal };
// Either end of a peer that can't connect directly tells Core, which plays the source through its own stream.
export type LiveFailedMessage = { type: "liveFailed"; peerId: string; error: string };
// The publisher echoes Core's uploadId to fail this request even before a recorder or media socket exists.
export type LiveUploadFailedMessage = {
  type: "liveUploadFailed";
  sourceId: string;
  uploadId: string;
  error: string;
};
