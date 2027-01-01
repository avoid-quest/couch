import { Predicate } from "effect";

import type { InterfaceSize } from "./appearance";
import type {
  AudioCaptureFormat,
  CaptureKind,
  CaptureSelection,
  CaptureSource,
  LiveAudioAction,
  LiveAudioError,
  NativeAudioInput,
} from "./capture";
import type { DeviceSharing } from "./device-sharing";
import type { ConnectionInfo, PlayerState } from "./protocol";
import type { UpdateAction, UpdateChannel, UpdateState } from "./updates";

export type { UpdateAction, UpdateState, UpdateTarget } from "./updates";

export type AppMode = {
  mode: "local" | "remote" | null;
  address: string | null;
  targets: string[];
  localSetupComplete: boolean;
  pins?: Record<string, string>;
};
export const trayLabelLength = 200;
export type TrayStatus = {
  couch: string;
  connection: string;
  network: boolean;
  sharing: string | null;
  pair: boolean;
};
export type TrayAction = "pair" | "settings" | "updates" | "stop-sharing";
export function isTrayStatus(value: unknown): value is TrayStatus {
  const status = value as TrayStatus;
  const label = (text: unknown) =>
    typeof text === "string" && text.length <= trayLabelLength;
  return (
    Predicate.isObjectOrArray(value) &&
    label(status.couch) &&
    label(status.connection) &&
    typeof status.network === "boolean" &&
    (status.sharing === null || label(status.sharing)) &&
    typeof status.pair === "boolean"
  );
}
export type CouchApp = {
  tvPresentation: boolean;
  deviceName?(name?: string): Promise<string | null>;
  deviceSharing?(
    sharing?: DeviceSharing
  ): Promise<DeviceSharing & { chosen?: false }>;
  errorReporting?(enabled?: boolean): Promise<boolean>;
  captureSources?(): Promise<CaptureSource[]>;
  systemAudioCapture?: boolean;
  prepareCapture?(selection: CaptureSelection | null): Promise<void>;
  liveAudio?(action: LiveAudioAction): Promise<AudioCaptureFormat | undefined>;
  nativeAudioInputs?(): Promise<NativeAudioInput[]>;
  liveOutput?(open: boolean): Promise<boolean>;
  onLiveAudioError?(listener: (error: LiveAudioError) => void): () => void;
  captureAccess?(kind: CaptureKind): Promise<string | null>;
  openCaptureSettings?(kind: CaptureKind): Promise<void>;
  mode(): Promise<AppMode>;
  choose(
    mode: "local" | "remote",
    address: string | null,
    confirm: boolean
  ): Promise<AppMode | null>;
  forget(address: string): Promise<AppMode | null>;
  completeLocalSetup(): Promise<AppMode>;
  connection(): Promise<ConnectionInfo>;
  interfaceSize(size?: InterfaceSize): Promise<InterfaceSize>;
  onAddresses(listener: (urls: string[]) => void): () => void;
  onWindowClosed?(listener: () => void): () => void;
  fullScreen?(enter?: boolean): Promise<boolean>;
  onFullScreen?(listener: (fullScreen: boolean) => void): () => void;
  updates(): Promise<UpdateState>;
  update?(action: UpdateAction): Promise<UpdateState>;
  checkForUpdates(): Promise<UpdateState>;
  setUpdateChannel(channel: UpdateChannel): Promise<UpdateState>;
  installUpdate(version?: string): Promise<void>;
  onUpdates(listener: (state: UpdateState) => void): () => void;
  showLogs(): Promise<void>;
  quit?(): Promise<void>;
  reportPlayback?(status: PlayerState["status"]): Promise<void>;
  trayStatus?(status: TrayStatus): Promise<void>;
  onTrayAction?(listener: (action: TrayAction) => void): () => void;
  shellReady?(): Promise<boolean>;
};
