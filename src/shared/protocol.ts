import type { LiveAudioSettings } from "./audio-settings";
import type { RadioProgrammeDetails } from "./radio";
import type { CollectionLink, MediaCollection, MediaShape, CoverSizes } from "./media";
import type { ProviderId, VideoQuality } from "./providers";
import type { WatchingProfile } from "./viewing";
import type { TvAppearance } from "./appearance";
import type { DeviceSharing } from "./device-sharing";
import type { LiveMetadata, LivePeer, LiveSignalMessage, LiveSource } from "./live-input";
import type { CaptureKind } from "./capture";
import type { CompressorSettings } from "@avoid.quest/media/effects";
import type { Chapter } from "@avoid.quest/sources";
import type { FxSettings } from "./fx";
import type { PlayOutput } from "./play-on";
import type { Tone } from "./tone";
import type { RemoteTextField } from "./remote";
import type { Edit, SessionPart } from "./session-parts";
import type { SetupStep } from "./setup";
import type { SoundRouteState } from "./sound";
import type { UpdateAction, UpdateState } from "./app-bridge";
import type { DisplayAction, DisplayState } from "./display";
export type { VideoQuality } from "./providers";

// tab: the window that asked, of several one Device may have open.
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
  // An item with no end: a radio station, a Live TV channel, a stream or a shared capture.
  endless?: boolean;
  // A radio station or Live TV channel in Couch's catalog; its programme is the Playback's radioProgramme.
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
// Runtime selection intent carried between renderers and the scheduled decoder.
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
export type ExternalSubtitle = { source: string; title: string; language?: string };
type NowPlaying = { title: string; artist?: string };
export type RadioProgramme = RadioProgrammeDetails & { playbackId: string };
export type RadioRetry = { attempt: number; maximum: number; retryAt: number | null };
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
// "menu" is OK held, which opens a focused item's menu.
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
  status: "unavailable" | "idle" | "loading" | "playing" | "paused" | "ended" | "error";
  buffering?: boolean;
  position: number;
  duration: number | null;
  volume: number;
  seekable: boolean;
  error: string | null;
  /** The error won't pass by trying again now: the source can't play here (DRM, region, sign-in, removed, offline). */
  lasting?: boolean;
  /** Its decoder broke at this place, and would there again. */
  broken?: boolean;
  /** Its browser plays this without Web Audio, so without the compressor, FX, Bass and Treble. */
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

// What a receiver is doing in its Playback, from its own reports and Core's checks. behind: its picture
// waits for data, or its speaker keeps losing sound to chunks that arrive late. stalled: Core couldn't
// send its speaker sound for most of the last few seconds. relayed: it gets the media through Couch
// because it couldn't fetch or connect on its own. cant-play: error says why.
export type ReceiverState = "joining" | "playing" | "behind" | "stalled" | "relayed" | "cant-play";
// A Device's picture and sound in one Playback (#644 ticket 9); the sound plays at the Device's own
// volume attenuated by the Playback's mixTrim. delay is the speaker's own Sendspin delay in milliseconds as it
// last reported it (ticket 10); delayActive while its sound plays in sync with other devices, when delay applies.
// state: its receiver state, while its Playback plays; error: why it can't play.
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
// mode: Direct (one device plays it), Relaxed (several devices in step) or Live. plays: what it plays,
// media from the queue or a capture: a sound, a screen or AirPlay.
// hostOnly: it plays in mpv, so only on the Device that runs Core. audioOnly: its item has no picture.
// choosing: a shared request to open Where it plays, sent only with askEveryDevice enabled; counts up per request.
// held: its publisher's output, left out while its own capture plays and returning after it.
// inSync: its live inputs play buffered in sync on its devices rather than directly on each (docs/adr/0001).
export type PlaybackSummary = {
  id: string;
  title?: string | null;
  // The series of an episode, whose title says only "S01E02 · Its name".
  series?: string;
  thumbnail?: string;
  // Its current item's place in history (HistoryItem.mediaId), which Continue leaves out while it plays.
  mediaId?: string;
  // Its current item's player.playbackId, for a command that means that item and not what follows it.
  playing?: string;
  running?: true;
  // This window may not control this Playback, so its title, artwork, item and source are left out.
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
/** Devices saved under a name, for everybody who uses this Couch, to play on them together (playOn, arrange). */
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
// Every Device has one volume and mute; on the TV with system audio they are the system's. tone: its Bass and Treble,
// wherever it plays but in Live and in a share that comes straight from its sender.
export type DeviceSummary = {
  id: string;
  name: string;
  online: boolean;
  updates?: boolean;
  tv?: boolean;
  // The Couch computer.
  host?: true;
  sharing?: DeviceSharing;
  // The highest picture its screen is for, while it's online and says so. Whoever plays something there asks for it.
  quality?: VideoQuality;
  volume: number;
  muted: boolean;
  tone?: Tone;
};

// Where this Device's Play goes: the Device it chose, else itself, else the Couch computer. While its Remote is open: that TV.
// missing: the one it chose can't be used now, so Play goes to deviceId until it can or another is chosen.
export type PlaysOn = {
  deviceId: string;
  missing?: { deviceId: string; reason: "offline" | "private" | "removed" };
};

// The Playback this window looks at, with what every window shares: Devices, Playbacks and settings.
// controlling: this server's selected output Device (the server's own by default), whose Playback is in view.
export type SessionState = {
  // Core's wall time (ms) when the Playback was at player.position: the anchor of its clock messages.
  positionAt?: number;
  controls?: PlaybackControls;
  controlling?: string;
  playsOn?: PlaysOn;
  textField?: RemoteTextField | null;
  queue: readonly QueueEntry[];
  // upcoming: the first entries Autoplay will play after Up next, in order, of total; GET /api/autoplay
  // pages through the rest.
  autoplay?: {
    enabled: boolean;
    contextTitle: string | null;
    upcoming: QueueEntry[];
    total?: number;
    pending?: boolean;
  };
  queueRemoval?: { entryId: string; token: string };
  currentEntryId: string | null;
  // An explicit Play's picture intent; stable across quality/transport reloads, null on Next/retry.
  presentationId?: string | null;
  playedBy?: PlaybackActor;
  // The looked-at Playback, its outputs, and every Playback and Device (#644 ticket 9).
  playback?: string | null;
  // All's attenuation of this Playback's selected sound: 100 preserves Device levels, 0 silences them. Only older
  // clients still set it; the one Volume folds it into Device levels.
  mixTrim?: number;
  compressor?: CompressorSettings;
  fx?: FxSettings;
  outputs?: Output[];
  playbacks?: PlaybackSummary[];
  devices?: DeviceSummary[];
  groups?: DeviceGroup[];
  liveSources?: LiveSource[];
  // target: the one Device a listener-removed or list-short notice is for.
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
  // Revision per client query-key root. A bump tells controllers to refetch that domain.
  versions?: Partial<Record<Domain, number>>;
  installationName?: string;
  setupStep?: SetupStep;
  appearance?: TvAppearance;
  // Couch-wide, admin-managed opt-in for shared live-source chooser requests. Defaults to false.
  askEveryDevice?: boolean;
  administratorClaimed?: boolean;
  radioRetry?: RadioRetry | null;
  radioProgramme?: RadioProgramme | null;
  webRetry?: { paused: boolean } | null;
  // What each quality choice plays of the current item, as its source names it ("1080p60"). A choice
  // without a label plays a format of unknown size; null when the source names no heights.
  videoQualities?: VideoQualityLabels | null;
  systemAudio?: SoundRouteState;
};
export type VideoQualityLabels = Partial<Record<Exclude<VideoQuality, "auto">, string>>;

// The Couch as this window sees it, whichever Playback it looks at.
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

// leave, pause, seek, next and stop take a playing item's id or a PlaybackSummary's: that one stays with the
// Playback when its item changes. inSync, solo and output take a PlaybackSummary's, else mean the looked-at Playback.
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
  // The host or an administrator removes a Live audio listener from a Playback (its PlaybackSummary id).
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
  // The controlled Playback's live inputs play in sync on its devices, buffered, or directly on each.
  | { type: "inSync"; inSync: boolean; playbackId?: string }
  | { type: "compressor"; playbackId: string; settings: Partial<CompressorSettings> }
  | { type: "fx"; playbackId: string; settings: FxSettings }
  | { type: "sharing"; sharing: DeviceSharing }
  // A Device's own word about its screen.
  | { type: "screenQuality"; quality: VideoQuality }
  | { type: "askEveryDevice"; enabled: boolean }
  // A new group, or what changes of the one with this id: a new name leaves its devices to whoever changes those.
  | { type: "saveGroup"; group: Pick<DeviceGroup, "id"> & Partial<DeviceGroup> }
  | { type: "removeGroup"; id: string }
  | { type: "control"; deviceId: string | null }
  // Where this Device's Play goes from now on, which Core keeps; null returns to its default (PlaysOn).
  | { type: "playsOn"; deviceId: string | null }
  // The PlaybackSummary id stays with the queue when its playing item changes.
  | { type: "selectPlayback"; playbackId: string }
  | { type: "navigate"; key: NavigationKey; deviceId?: string }
  | { type: "text"; deviceId: string; token: string; text: string; submit?: boolean }
  // With playNow, deviceId plays on that Device, which this window then controls and its next Play goes to.
  // outputs names several instead, the one it goes to first: they start one Playback together.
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
      // The PlaybackSummary id of what the player showed: it goes there, wherever this Device's own Play goes.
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
  // Takes every waiting entry out of Up next at once; restoreRemoved puts them back.
  | { type: "clearUpNext" }
  | { type: "restoreRemoved"; token: string }
  // Takes back what Queue added, as far as it still waits: one entry, or all of a list.
  | { type: "unqueue"; entryIds: string[] }
  | { type: "move"; entryId: string; beforeEntryId: string | null }
  | { type: "play"; entryId: string; fromStart?: boolean }
  | { type: "videoQuality"; playbackId: string; quality: VideoQuality }
  | { type: "pause"; playbackId: string; paused: boolean }
  | { type: "seek"; playbackId: string; position: number; relative?: boolean }
  // A Device's volume or mute. Without deviceId, the one Volume: every Device in the controlled Playback's sound
  // you may control, scaled so the loudest plays at `volume` with any trim folded in, or the controlled Device when none is.
  // moving: a finger still moves it, so only its speakers hear of it. The last one goes without, also to take it back.
  | { type: "mute"; muted: boolean; deviceId?: string }
  | { type: "volume"; volume: number; deviceId?: string; moving?: true }
  | ({ type: "tone"; deviceId: string } & Tone)
  | { type: "preferences"; profileId: string; preferences: Partial<ProfilePlaybackPreferences> }
  | {
      type: "savePlaybackDefault";
      profileId: string;
      playbackId: string;
      setting: "audio" | "subtitles" | "speed";
    }
  | { type: "track"; playbackId: string; kind: "audio" | "subtitle"; index: number }
  | { type: "speed"; playbackId: string; speed: number }
  | { type: "holdSpeed"; playbackId: string; held: boolean }
  | { type: "audioDelay"; playbackId: string; delay: number }
  | { type: "subtitleDelay"; playbackId: string; delay: number }
  | { type: "next"; playbackId: string }
  | { type: "stop"; playbackId?: string }
  | { type: "undoStop"; stoppedId: string }
  // Solo: only that Device keeps the controlled Playback, with its picture (when it shows one) and
  // sound. allSpeakers (All, which only older clients offer) trims the Playback's existing sound from 0 to 100,
  // preserving its outputs and every Device's volume and mute.
  | { type: "solo"; deviceId: string; playbackId?: string }
  // What a Playback plays on, as a whole: each Device named plays what it says (as before where it says nothing), and
  // every other leaves. All of it is allowed, or nothing changes.
  | { type: "arrange"; outputs: PlayOutput[]; playbackId?: string }
  | { type: "allSpeakers"; level: number }
  // A Device's picture and sound in the controlled Playback. level 0 takes the Device's
  // sound out and keeps its volume, more sets its volume and puts its sound in.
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
// Every Device plays what Core sends it and reports back; Core listens only to the one it chose (#644 ticket 6).
export type PlayerMessage = { type: "player"; state: PlayerState };
// A receiver that can't keep up says so: its picture waits for data, or its speaker keeps losing late chunks.
export type BehindMessage = { type: "behind"; picture: boolean; sound: boolean };
// Where the Playback is, as an anchor: position at Core's wall time `at` (ms), moving `rate` seconds per
// second (0 while paused or waiting). Core sends a new one only when it changes; clients move on their own.
export type PlaybackClock = Pick<PlayerState, "playbackId" | "position" | "duration"> & {
  at: number;
  rate: number;
};
/** A page asks with it whether Core is still there, and Core answers with the same. */
export const aliveMessage = JSON.stringify({ type: "alive" });
export type ServerMessage =
  | { type: "alive" }
  | { type: "liveIceServers"; iceServers: RTCIceServer[] }
  | LiveSignalMessage
  // upload: Core needs the publisher's encoded capture, for a playback in sync or a receiver it relays to.
  // uploadId identifies this request so delayed recorder errors cannot fail a later retry of the same source.
  | { type: "livePeers"; sourceId: string; peers: LivePeer[]; upload: boolean; uploadId?: string }
  | { type: "updates"; requestId: string; action: UpdateAction }
  | ({ type: "clock" } & PlaybackClock)
  // Core's Unix time in milliseconds, once per connection: elapsed Live times count on it.
  | { type: "time"; now: number }
  // What a window sees, in parts sent as each changes (session-parts.ts). A changed queue goes right before its Playback.
  | { type: "couch"; couch: CouchState }
  | { type: "queue"; queue: SessionState["queue"] }
  | { type: "playback"; playback: Omit<SessionState, keyof CouchState | "queue" | "outputs"> }
  | { type: "outputs"; outputs: Output[] }
  // What changed in the text of the part last sent, for a window that asks for edits.
  | { type: "edit"; part: SessionPart; edit: Edit }
  | { type: "navigation"; key: NavigationKey }
  | { type: "text"; requestId: string; token: string; text: string; submit: boolean }
  | { type: "player"; command: PlaybackCommand }
  // This tab plays its Device's sound in a synced Playback over Sendspin (#644 ticket 10), or
  // shows its picture and needs only the Sendspin clock (ticket 11).
  | {
      type: "sendspin";
      listen: boolean;
      watch: boolean;
      live?: LiveAudioSettings & { sourceId: string };
      tone?: Tone;
    }
  // removal: what emptied Up next, whose queueRemoval a window that went on to another Playback never sees.
  | {
      type: "result";
      requestId: string;
      ok: boolean;
      error?: string;
      removal?: SessionState["queueRemoval"];
    };

// A muted picture follows the Sendspin clock of its Playback's group (#644 ticket 11). pts: the
// clock is the source's own timestamps (live), else the item's position.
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
  // eventStart: an HLS EVENT playlist starts at its first segment instead of the live edge.
  // mpegts: raw MPEG-TS for mpegts.js. mpv: Chromium can't decode it, so Core's own mpv plays it (#644 ticket 1).
  // hls: Pass-through found an HLS playlist, which hls.js plays where the engine can't.
  // audioTrack, subtitleTrack and subtitleDelay carry the chosen tracks when playback moves to another Device (#644 ticket 9).
  | {
      type: "load";
      playbackId: string;
      source: string;
      // What the server of a station or channel calls its sound.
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
  // What comes after the current item, to have ready. It plays once its own load comes.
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
  | { type: "track"; playbackId: string; kind: "audio" | "subtitle"; index: number }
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

// Main and Core talk over the utilityProcess parent port (app/main.ts, src/main.ts).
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
