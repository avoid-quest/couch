import type { CompressorSettings } from "@avoid.quest/media/effects";
import type { Chapter } from "@avoid.quest/sources";

import type { UpdateAction, UpdateState } from "./app-bridge";
import type { TvAppearance } from "./appearance";
import type { LiveAudioSettings } from "./audio-settings";
import type { CaptureKind } from "./capture";
import type { DeviceSharing } from "./device-sharing";
import type { DisplayAction, DisplayState } from "./display";
import type { FxSettings } from "./fx";
import type {
  LiveMetadata,
  LivePeer,
  LiveSignalMessage,
  LiveSource,
} from "./live-input";
import type {
  CollectionLink,
  MediaCollection,
  MediaShape,
  CoverSizes,
} from "./media";
import type { PlayOutput } from "./play-on";
import type { ProviderId, VideoQuality } from "./providers";
import type { RadioProgrammeDetails } from "./radio";
import type { RemoteTextField } from "./remote";
import type { Edit, SessionPart } from "./session-parts";
import type { SetupStep } from "./setup";
import type { SoundRouteState } from "./sound";
import type { Tone } from "./tone";
import type { WatchingProfile } from "./viewing";
export type { VideoQuality } from "./providers";

export type PlaybackActor = { deviceId: string; name: string; tab?: string };
export type PlaybackCollection = MediaCollection;
export type QueueEntry = {
  creator?: CollectionLink;
  subtitle?: string;
  description?: string;
  id: string;
  title: string;
  source: string;
  thumbnail?: string;
  images?: CoverSizes;
  duration?: number;
  endless?: boolean;
  station?: { id: string; name: string };
  liveSourceId?: string;
  quality?: VideoQuality;
  automaticTitle?: boolean;
  kind?: "radio";
  addedBy?: PlaybackActor;
  collection?: PlaybackCollection;
};
export type MediaTrack = {
  id: string;
  index: number;
  kind: "video" | "audio" | "subtitle";
  label: string;
  language: string;
  selected: boolean;
};
export type AudioSelection = Pick<MediaTrack, "index" | "language" | "label">;
export type ProfilePlaybackPreferences = {
  audioLanguage: string;
  subtitleLanguage: string;
  subtitles: "auto" | "off";
  speed: number;
  autoplay?: boolean;
};
export type PlaybackPreferences = {
  profile: ProfilePlaybackPreferences;
  device: { audioDelay: number };
};
export type ExternalSubtitle = {
  source: string;
  title: string;
  language?: string;
};
type NowPlaying = { title: string; artist?: string };
export type RadioProgramme = RadioProgrammeDetails & { playbackId: string };
export type RadioRetry = {
  attempt: number;
  maximum: number;
  retryAt: number | null;
};
export type Domain =
  | "progress"
  | "radio"
  | "iptv"
  | "providers"
  | "playlists"
  | "for-later"
  | "hidden"
  | "home"
  | "identified"
  | "devices"
  | "settings"
  | "sound"
  | "bluetooth"
  | "display";
export type NavigationKey =
  | "up"
  | "down"
  | "left"
  | "right"
  | "select"
  | "menu"
  | "back"
  | "home"
  | "info";

export type PlayerState = {
  playbackId: string | null;
  status:
    | "unavailable"
    | "idle"
    | "loading"
    | "playing"
    | "paused"
    | "ended"
    | "error";
  buffering?: boolean;
  position: number;
  duration: number | null;
  volume: number;
  seekable: boolean;
  error: string | null;
  lasting?: boolean;
  broken?: boolean;
  cantMix?: boolean;
  tracks?: MediaTrack[];
  chapters?: readonly Chapter[];
  speed?: number;
  audioDelay?: number;
  subtitleDelay?: number;
  subtitleError?: string | null;
  nowPlaying?: NowPlaying | null;
  timeline?: { mapping: "hls" | "media" | "unavailable"; error?: string };
};

export type ReceiverState =
  | "joining"
  | "playing"
  | "behind"
  | "stalled"
  | "relayed"
  | "cant-play";
export type Output = {
  deviceId: string;
  picture: boolean;
  sound: boolean;
  delay?: number;
  delayActive?: boolean;
  local?: boolean;
  state?: ReceiverState;
  error?: string;
};
export type PlaybackSummary = {
  id: string;
  title?: string | null;
  series?: string;
  thumbnail?: string;
  mediaId?: string;
  playing?: string;
  running?: true;
  private?: true;
  status: PlayerState["status"];
  outputs: Output[];
  hostOnly?: boolean;
  audioOnly?: boolean;
  liveSourceId?: string;
  choosing?: number;
  held?: Output;
  inSync?: boolean;
  mode: "direct" | "relaxed" | "live";
  plays: "media" | "sound" | "screen" | "airplay";
  delivery?: "direct" | "scheduled" | "webrtc" | "mpv";
};
export type DeviceGroup = { id: string; name: string; outputs: PlayOutput[] };
export type PlaybackControls = {
  programme: boolean;
  queue: boolean;
  seek: boolean;
  speed: boolean;
  audioDelay: boolean;
  subtitleDelay: boolean;
  leave: boolean;
};
export type DeviceSummary = {
  id: string;
  name: string;
  online: boolean;
  updates?: boolean;
  tv?: boolean;
  host?: true;
  sharing?: DeviceSharing;
  quality?: VideoQuality;
  volume: number;
  muted: boolean;
  tone?: Tone;
};

export type PlaysOn = {
  deviceId: string;
  missing?: { deviceId: string; reason: "offline" | "private" | "removed" };
};

export type SessionState = {
  positionAt?: number;
  controls?: PlaybackControls;
  controlling?: string;
  playsOn?: PlaysOn;
  textField?: RemoteTextField | null;
  queue: readonly QueueEntry[];
  autoplay?: {
    enabled: boolean;
    contextTitle: string | null;
    upcoming: QueueEntry[];
    total?: number;
    pending?: boolean;
  };
  queueRemoval?: { entryId: string; token: string };
  currentEntryId: string | null;
  presentationId?: string | null;
  playedBy?: PlaybackActor;
  playback?: string | null;
  mixTrim?: number;
  compressor?: CompressorSettings;
  fx?: FxSettings;
  outputs?: Output[];
  playbacks?: PlaybackSummary[];
  devices?: DeviceSummary[];
  groups?: DeviceGroup[];
  liveSources?: LiveSource[];
  activity?: {
    id: string;
    actor: PlaybackActor;
    text: string;
    kind?: "sharing-stopped" | "listener-removed" | "list-short";
    target?: string;
  };
  queueCursorEntryId?: string | null;
  queueError?: string | null;
  player: PlayerState;
  activeProfile: WatchingProfile;
  preferences?: PlaybackPreferences;
  progressError?: string | null;
  versions?: Partial<Record<Domain, number>>;
  installationName?: string;
  setupStep?: SetupStep;
  appearance?: TvAppearance;
  askEveryDevice?: boolean;
  administratorClaimed?: boolean;
  radioRetry?: RadioRetry | null;
  radioProgramme?: RadioProgramme | null;
  webRetry?: { paused: boolean } | null;
  videoQualities?: VideoQualityLabels | null;
  systemAudio?: SoundRouteState;
};
export type VideoQualityLabels = Partial<
  Record<Exclude<VideoQuality, "auto">, string>
>;

type CouchState = Pick<
  SessionState,
  | "versions"
  | "installationName"
  | "setupStep"
  | "appearance"
  | "askEveryDevice"
  | "administratorClaimed"
  | "activeProfile"
  | "preferences"
  | "systemAudio"
  | "playbacks"
  | "devices"
  | "groups"
  | "liveSources"
>;

export type Action =
  | {
      type: "publishLive";
      sourceId: string;
      uploadToken: string;
      kind: CaptureKind;
      audio: boolean;
      video: boolean;
      name?: string;
      intent?: "relaxed" | "live";
      audioDelivery?: "pcm";
      metadata?: LiveMetadata;
    }
  | { type: "updateLiveMetadata"; sourceId: string; metadata: LiveMetadata }
  | { type: "endLive"; sourceId: string }
  | { type: "leave"; playbackId: string }
  | { type: "removeLiveListener"; playbackId: string; deviceId: string }
  | {
      type: "playLive";
      sourceId: string;
      deviceId?: string;
      playNow?: boolean;
      placement?: "next";
      picture?: boolean;
      sound?: boolean;
    }
  | { type: "inSync"; inSync: boolean; playbackId?: string }
  | {
      type: "compressor";
      playbackId: string;
      settings: Partial<CompressorSettings>;
    }
  | { type: "fx"; playbackId: string; settings: FxSettings }
  | { type: "sharing"; sharing: DeviceSharing }
  | { type: "screenQuality"; quality: VideoQuality }
  | { type: "askEveryDevice"; enabled: boolean }
  | { type: "saveGroup"; group: Pick<DeviceGroup, "id"> & Partial<DeviceGroup> }
  | { type: "removeGroup"; id: string }
  | { type: "control"; deviceId: string | null }
  | { type: "playsOn"; deviceId: string | null }
  | { type: "selectPlayback"; playbackId: string }
  | { type: "navigate"; key: NavigationKey; deviceId?: string }
  | {
      type: "text";
      deviceId: string;
      token: string;
      text: string;
      submit?: boolean;
    }
  | {
      type: "enqueue";
      entry: QueueEntry;
      playNow?: boolean;
      placement?: "next";
      deviceId?: string;
      outputs?: PlayOutput[];
    }
  | {
      type: "enqueueProvider";
      provider: ProviderId;
      url: string;
      shape: MediaShape;
      title?: string;
      thumbnail?: string;
      playNow?: boolean;
      fromStart?: boolean;
      quality?: VideoQuality;
      placement?: "next";
      collection?: PlaybackCollection;
      deviceId?: string;
      outputs?: PlayOutput[];
      playbackId?: string;
    }
  | {
      type: "enqueueRadio";
      stationId: string;
      entryId: string;
      playNow?: boolean;
      placement?: "next";
      deviceId?: string;
      outputs?: PlayOutput[];
    }
  | {
      type: "enqueueWeb";
      entryId: string;
      url: string;
      title?: string;
      thumbnail?: string;
      quality?: VideoQuality;
      playNow?: boolean;
      fromStart?: boolean;
      placement?: "next";
      deviceId?: string;
      outputs?: PlayOutput[];
    }
  | { type: "remove"; entryId: string }
  | { type: "clearUpNext" }
  | { type: "restoreRemoved"; token: string }
  | { type: "unqueue"; entryIds: string[] }
  | { type: "move"; entryId: string; beforeEntryId: string | null }
  | { type: "play"; entryId: string; fromStart?: boolean }
  | { type: "videoQuality"; playbackId: string; quality: VideoQuality }
  | { type: "pause"; playbackId: string; paused: boolean }
  | { type: "seek"; playbackId: string; position: number; relative?: boolean }
  | { type: "mute"; muted: boolean; deviceId?: string }
  | { type: "volume"; volume: number; deviceId?: string; moving?: true }
  | ({ type: "tone"; deviceId: string } & Tone)
  | {
      type: "preferences";
      profileId: string;
      preferences: Partial<ProfilePlaybackPreferences>;
    }
  | {
      type: "savePlaybackDefault";
      profileId: string;
      playbackId: string;
      setting: "audio" | "subtitles" | "speed";
    }
  | {
      type: "track";
      playbackId: string;
      kind: "audio" | "subtitle";
      index: number;
    }
  | { type: "speed"; playbackId: string; speed: number }
  | { type: "holdSpeed"; playbackId: string; held: boolean }
  | { type: "audioDelay"; playbackId: string; delay: number }
  | { type: "subtitleDelay"; playbackId: string; delay: number }
  | { type: "next"; playbackId: string }
  | { type: "stop"; playbackId?: string }
  | { type: "undoStop"; stoppedId: string }
  | { type: "solo"; deviceId: string; playbackId?: string }
  | { type: "arrange"; outputs: PlayOutput[]; playbackId?: string }
  | { type: "allSpeakers"; level: number }
  | {
      type: "output";
      deviceId: string;
      playbackId?: string;
      picture?: boolean;
      level?: number;
      delay?: number;
    };

export type ClientMessage = {
  type: "command";
  requestId: string;
  action: Action;
  targetDeviceId?: string;
};
export type PlayerMessage = { type: "player"; state: PlayerState };
export type BehindMessage = {
  type: "behind";
  picture: boolean;
  sound: boolean;
};
export type PlaybackClock = Pick<
  PlayerState,
  "playbackId" | "position" | "duration"
> & {
  at: number;
  rate: number;
};
export const aliveMessage = JSON.stringify({ type: "alive" });
export type ServerMessage =
  | { type: "alive" }
  | { type: "liveIceServers"; iceServers: RTCIceServer[] }
  | LiveSignalMessage
  | {
      type: "livePeers";
      sourceId: string;
      peers: LivePeer[];
      upload: boolean;
      uploadId?: string;
    }
  | { type: "updates"; requestId: string; action: UpdateAction }
  | ({ type: "clock" } & PlaybackClock)
  | { type: "time"; now: number }
  | { type: "couch"; couch: CouchState }
  | { type: "queue"; queue: SessionState["queue"] }
  | {
      type: "playback";
      playback: Omit<SessionState, keyof CouchState | "queue" | "outputs">;
    }
  | { type: "outputs"; outputs: Output[] }
  | { type: "edit"; part: SessionPart; edit: Edit }
  | { type: "navigation"; key: NavigationKey }
  | {
      type: "text";
      requestId: string;
      token: string;
      text: string;
      submit: boolean;
    }
  | { type: "player"; command: PlaybackCommand }
  | {
      type: "sendspin";
      listen: boolean;
      watch: boolean;
      live?: LiveAudioSettings & { sourceId: string };
      tone?: Tone;
    }
  | {
      type: "result";
      requestId: string;
      ok: boolean;
      error?: string;
      removal?: SessionState["queueRemoval"];
    };

export type Follow = {
  group: string;
  pts: boolean;
  timeline?: {
    kind: "position" | "source-pts";
    generation: string;
    mapping: "hls" | "media" | "unavailable";
  };
};
export type PlaybackCommand =
  | { type: "audioPause" }
  | {
      type: "load";
      playbackId: string;
      source: string;
      mimeType?: string;
      audioSource?: string;
      startPosition?: number;
      paused?: boolean;
      preferences?: ProfilePlaybackPreferences & { audioDelay: number };
      subtitles?: ExternalSubtitle[];
      radio?: boolean;
      eventStart?: boolean;
      mpegts?: boolean;
      mpv?: boolean;
      hls?: boolean;
      audioTrack?: number;
      subtitleTrack?: number;
      subtitleDelay?: number;
      follow?: Follow;
      liveSourceId?: string;
      livePeerId?: string;
      liveOutput?: { picture: boolean; sound: boolean; volume: number };
      output?: { picture: boolean; sound: boolean };
      compressor?: CompressorSettings;
      fx?: FxSettings;
      tone?: Tone;
    }
  | { type: "next"; load: Extract<PlaybackCommand, { type: "load" }> }
  | {
      type: "follow";
      playbackId: string;
      follow: Follow | null;
      compressor?: CompressorSettings;
      fx?: FxSettings;
      tone?: Tone;
    }
  | { type: "compressor"; playbackId: string; settings: CompressorSettings }
  | { type: "fx"; playbackId: string; settings: FxSettings }
  | { type: "tone"; playbackId: string; tone?: Tone }
  | ({ type: "addSubtitle"; playbackId: string } & ExternalSubtitle)
  | { type: "pause"; playbackId: string; paused: boolean }
  | { type: "seek"; playbackId: string; position: number }
  | { type: "volume"; volume: number }
  | {
      type: "track";
      playbackId: string;
      kind: "audio" | "subtitle";
      index: number;
    }
  | { type: "speed"; playbackId: string; speed: number }
  | { type: "audioDelay"; playbackId: string; delay: number }
  | { type: "subtitleDelay"; playbackId: string; delay: number }
  | { type: "stop" };

export type ConnectionInfo = {
  origin: string;
  token: string;
  pairingCode: string;
  urls: string[];
};

export type AppMessage =
  | { type: "errorReporting"; enabled: boolean }
  | { type: "display"; requestId: string; state?: DisplayState; error?: string }
  | { type: "updates"; requestId: string; state?: UpdateState; error?: string }
  | { type: "tvMode"; requestId: string; error?: string }
  | { type: "renamed" }
  | { type: "shutdown" };
export type CoreMessage =
  | { type: "ready"; origin: string; urls: string[]; pairingCode: string }
  | { type: "addresses"; urls: string[] }
  | { type: "display"; requestId: string; action: DisplayAction }
  | { type: "updates"; requestId: string; action: UpdateAction }
  | { type: "tvMode"; requestId: string; enabled: boolean };
