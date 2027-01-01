export type CaptureKind = "system-audio" | "screen" | "microphone";
export type CaptureSource = {
  id: string;
  name: string;
  kind: "screen" | "window";
  thumbnail?: string;
};
export type CaptureSelection = {
  kind: CaptureKind;
  sourceId?: string;
  audio?: boolean;
};

export const directUploadHeader = "couch-direct-upload";
export type NativeBufferFrames = 120 | 256 | 512 | 1024;
export type NativeChannelMap = [number] | [number, number];

export type LiveAudioAction = { id: string } & (
  | {
      op: "prepare";
      deviceId: string;
      sampleRate?: 44100 | 48000;
      bufferFrames?: NativeBufferFrames;
      channelMap?: NativeChannelMap;
    }
  | { op: "upload"; uploadId: string; url: string }
  | { op: "stop-upload"; uploadId: string }
  | { op: "mute"; muted: boolean }
  | { op: "buffer"; bufferFrames: NativeBufferFrames }
  | { op: "channels"; channelMap: NativeChannelMap }
  | { op: "stop" }
);
export type LiveAudioError = { id: string; uploadId?: string; error: string };

export type AudioCaptureFormat = {
  sampleRate: number;
  channels: number;
  native?: {
    requestedFrames: number;
    reportedFrames: number;
    inputLatencyMs?: number;
    inputChannels?: number;
    channelMap?: NativeChannelMap;
  };
};
export type NativeAudioInput = {
  uid: string;
  name: string;
  channels: number;
  nominalRate: 44100 | 48000;
  ownerHalBufferFrames: number;
};
export type AudioInput = {
  deviceId: string;
  label: string;
  nativeChannels?: number;
};
