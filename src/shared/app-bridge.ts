import { Predicate } from "effect";
import type { InterfaceSize } from "./appearance";
import type { ConnectionInfo, PlayerState } from "./protocol";
import type { DeviceSharing } from "./device-sharing";
import type { UpdateAction, UpdateChannel, UpdateState } from "./updates";
import type {
  AudioCaptureFormat,
  CaptureKind,
  CaptureSelection,
  CaptureSource,
  LiveAudioAction,
  LiveAudioError,
  NativeAudioInput,
} from "./capture";

export type { UpdateAction, UpdateState, UpdateTarget } from "./updates";

// The Couch app's preload (app/preload.ts) gives its window this bridge to Main (app/main.ts).
// Full mode ("local") hosts Couch on this computer; Client mode ("remote") shows another Couch.
export type AppMode = {
  mode: "local" | "remote" | null;
  address: string | null;
  targets: string[];
  localSetupComplete: boolean;
  /** Each other Couch's certificate key, by hostname; absent until this computer reached or forgot one. */
  pins?: Record<string, string>;
};
/** The longest label the desktop app's tray takes from a page. */
export const trayLabelLength = 200;
/** What the desktop app's tray says of the Couch its window shows (app/tray.ts). */
export type TrayStatus = {
  couch: string;
  connection: string;
  network: boolean;
  /** What this window shares and where, in the app's words; null when it shares nothing. */
  sharing: string | null;
  /** This device may pair others. */
  pair: boolean;
};
export type TrayAction = "pair" | "settings" | "updates" | "stop-sharing";
/** Is it a status a page may give the tray: short labels only, since another Couch's page may send it. */
export function isTrayStatus(value: unknown): value is TrayStatus {
  const status = value as TrayStatus;
  const label = (text: unknown) => typeof text === "string" && text.length <= trayLabelLength;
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
  /** Reads, or saves, this computer's name; null until it has one. Older apps lack it. */
  deviceName?(name?: string): Promise<string | null>;
  /**
   * Reads, or saves, what this computer shares with every Couch it joins. `chosen` is false while nobody chose. Older
   * apps lack it.
   */
  deviceSharing?(sharing?: DeviceSharing): Promise<DeviceSharing & { chosen?: false }>;
  errorReporting?(enabled?: boolean): Promise<boolean>;
  /** Capture starts only in this app's own window. Older apps lack these methods. */
  captureSources?(): Promise<CaptureSource[]>;
  /** Whether display capture can include system audio. Older apps lack it. */
  systemAudioCapture?: boolean;
  /** Selects one capture request; null cancels a prepared selection. */
  prepareCapture?(selection: CaptureSelection | null): Promise<void>;
  /** Desktop Live microphone capture owned by Main, independent of this page's render loop. */
  liveAudio?(action: LiveAudioAction): Promise<AudioCaptureFormat | undefined>;
  nativeAudioInputs?(): Promise<NativeAudioInput[]>;
  /**
   * Linux, where it can: the output Live opens after `false` has short buffers. Once it's open, `true` resolves whether
   * they hold; if not, Live opens another output, with the usual ones.
   */
  liveOutput?(open: boolean): Promise<boolean>;
  onLiveAudioError?(listener: (error: LiveAudioError) => void): () => void;
  /** What to allow in the system's settings before capturing this kind; null when nothing. */
  captureAccess?(kind: CaptureKind): Promise<string | null>;
  /** Opens the system's setting that allows this kind. */
  openCaptureSettings?(kind: CaptureKind): Promise<void>;
  mode(): Promise<AppMode>;
  // null: the window is loading the chosen Couch.
  choose(
    mode: "local" | "remote",
    address: string | null,
    confirm: boolean,
  ): Promise<AppMode | null>;
  forget(address: string): Promise<AppMode | null>;
  completeLocalSetup(): Promise<AppMode>;
  connection(): Promise<ConnectionInfo>;
  interfaceSize(size?: InterfaceSize): Promise<InterfaceSize>;
  onAddresses(listener: (urls: string[]) => void): () => void;
  /** Closing hides the window, which keeps hosting and playing; the page ends its sharing. Older apps lack it. */
  onWindowClosed?(listener: () => void): () => void;
  /** Makes the window fullscreen or not when given; resolves whether it is. The TV and older apps lack it. */
  fullScreen?(enter?: boolean): Promise<boolean>;
  /** The window entered or left fullscreen, by Couch or by the system's own controls. */
  onFullScreen?(listener: (fullScreen: boolean) => void): () => void;
  updates(): Promise<UpdateState>;
  update?(action: UpdateAction): Promise<UpdateState>;
  checkForUpdates(): Promise<UpdateState>;
  setUpdateChannel(channel: UpdateChannel): Promise<UpdateState>;
  // Legacy methods stay available to older remote renderers. New ones use update.
  installUpdate(version?: string): Promise<void>;
  onUpdates(listener: (state: UpdateState) => void): () => void;
  showLogs(): Promise<void>;
  /** Quits this app and shuts down its Core, even when the system tray is unavailable. */
  quit?(): Promise<void>;
  // The TV's own renderer also plays in Client mode, without a local Core.
  reportPlayback?(status: PlayerState["status"]): Promise<void>;
  /** The tray's status line, Pair a device and sharing. Older apps lack these. */
  trayStatus?(status: TrayStatus): Promise<void>;
  onTrayAction?(listener: (action: TrayAction) => void): () => void;
  /** Tells the app that this page's shell mounted; false when it was not this window's current page. Older apps lack it. */
  shellReady?(): Promise<boolean>;
};
