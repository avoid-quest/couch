import type { AudioError } from "@avoid.quest/media";
import { nativeEffects } from "@avoid.quest/media/effects";
import { isOpenDawSupported, openDaw } from "@avoid.quest/media/opendaw";
import { createPlayer, edit, type Channel, type ResolvedSource } from "@avoid.quest/media/player";
import { emptyQueue } from "@avoid.quest/media/queue";
import { positionAt } from "@avoid.quest/media/sync";
import { Effect, Scope } from "effect";
import type {
  ExternalSubtitle,
  Follow,
  MediaTrack,
  PlaybackCommand,
  PlayerState,
} from "../../shared/protocol";
import { fxActive } from "../../shared/fx";
import { toneBands } from "../../shared/tone";
import { reportBehind } from "./behind";
import { setBuffered, setLocalMedia } from "./buffered";
import { localDeviceName } from "./device-id";
import { takeTappedElements } from "./parts";
import { setHere } from "./here";
import { soundClock } from "./sound-clock";
import { setPlayerBlocked } from "./tap-to-hear";
import { failed } from "../toasts";

// Every Device plays what its Core sends it: the Device fetches the source itself, through kit's player. Core's `load`
// becomes the one channel of the player's mix, each later command a change of it, and what the player says of that
// channel is what Core hears.
type Load = Extract<PlaybackCommand, { type: "load" }>;
/** What the channel plays: Core's load, or the stream of a capture with the tracks it has by now. */
type Item = { id: string; load: Load; stream?: MediaStream; trackIds?: string[] };
const CHANNEL = "playback";
/** In seconds: how far a seek stays from the end. */
const justBeforeEnd = 0.2;

let playbackId: string | null = null;
/** Why a capture's connection failed, which the player can't know. */
let streamError: string | null = null;
/** How fast the shared programme goes, also while it is paused, once its clock has said so. */
let sharedSpeed: number | undefined;
/** The item that last followed a shared clock, and when another took its place, until the clock is where that one starts. */
let followed: Load | undefined;
let changedAt: number | undefined;
/** Where the clock last led that item, and when. */
let ledTo = 0;
let ledAt = 0;
/** What was loaded ahead. A picture starts once its sound runs: one that waits for that to begin starts late. */
let ready: Load | undefined;
/** How much later than its picture this Device plays a sound that comes apart. */
let audioDelay = 0;
/** Where Core last sent it. */
let goesTo = 0;

// From Core's load to the channel.

/** Its sound plays elsewhere, or nowhere. */
const isSilent = ({ follow, output }: Load) => !!follow || output?.sound === false;
/** The shared clock counts in the broadcast's timestamps, which only hls.js tells. */
const needsTimestamps = ({ follow, mpegts }: Load) =>
  !mpegts && (follow?.timeline?.kind === "source-pts" || !!follow?.pts);
// Couch relays its own HLS, so hls.js can read it and gives every browser the same live timeline; another
// site's may refuse the page, and only the browser's own HLS plays without CORS. Each is the other's fallback.
const prefersHlsJs = (load: Load) =>
  needsTimestamps(load) || new URL(load.source, location.href).origin === location.origin;
const subtitleFile = ({ source, title, language }: ExternalSubtitle) => ({
  url: source,
  label: title,
  language,
});

// hls.js's own policy, but it asks for a failed segment for 15 s and not for 31 before it gives up. Its settings
// replace each other whole.
const fragLoadPolicy = {
  default: {
    maxTimeToFirstByteMs: 10_000,
    maxLoadTimeMs: 120_000,
    timeoutRetry: { maxNumRetry: 4, retryDelayMs: 0, maxRetryDelayMs: 0 },
    errorRetry: { maxNumRetry: 4, retryDelayMs: 1000, maxRetryDelayMs: 8000 },
  },
};

const addressOf = (load: Load): ResolvedSource => ({
  url: load.source,
  mimeType: load.mimeType,
  sound: load.audioSource,
  // Pass-through says whether a source is HLS; without it, the path does.
  protocol: load.mpegts ? "mpegts" : needsTimestamps(load) || load.hls ? "hls" : undefined,
  live: load.radio,
  // The app allows googlevideo in CORS mode (app/main.ts); browsers fetch it without CORS.
  cors:
    !!window.couchApp && new URL(load.source, location.href).hostname.endsWith(".googlevideo.com"),
  hls: prefersHlsJs(load) ? ["hls.js", "native"] : ["native", "hls.js"],
  // Core caps a master at the chosen quality: start there, and step down when the link can't carry it.
  startQuality: "highest",
  subtitles: load.subtitles?.map(subtitleFile),
  // In-band captions would show beside the files and bypass Off.
  hlsConfig: {
    enableCEA708Captions: !load.subtitles?.length,
    fragLoadPolicy,
    // After a hiccup the better quality comes back; hls.js would leave it for good.
    errorPenaltyExpireMs: 10_000,
  },
  mpegtsConfig: { liveBufferLatencyChasing: !load.follow },
});

const effectsOf = (load: Load): Channel["effects"] => {
  const { compressor, fx, liveSourceId, tone } = load;
  if (liveSourceId || isSilent(load)) return [];
  return [
    ...(compressor ? [{ ...compressor, id: "compressor", type: "nativeCompressor" as const }] : []),
    ...(fx && fxActive(fx) ? fx.effects : []),
    ...(tone ? toneBands(tone) : []).map(({ type, ...band }) => ({
      ...band,
      id: type,
      type: "nativeFilter" as const,
      shape: type,
      enabled: true,
    })),
  ];
};

/** A picture of shared sound keeps to that sound's clock, whatever this Device's own sound needs. */
const soundDelayOf = ({ follow }: Load) => (follow ? 0 : audioDelay);
/** Core says -1 for no subtitles. */
const trackAt = (index: number) => (index < 0 ? undefined : index);
/** The one chosen on another Device, or the profile's language. */
const subtitleTrackOf = ({ preferences, subtitleTrack }: Load) => {
  if (subtitleTrack !== undefined) return trackAt(subtitleTrack);
  return preferences?.subtitles === "off" ? undefined : preferences?.subtitleLanguage;
};

/** These play it through Web Audio, for which Core sends it again from an address that the page may read. */
const needsWebAudio = ({ compressor, fx, tone }: Load) =>
  !!compressor?.enabled || fxActive(fx) || !!tone;

const itemOf = (load: Load, stream?: MediaStream): Item => ({
  id: load.playbackId,
  load,
  ...(stream ? { stream, trackIds: stream.getTracks().map((track) => track.id) } : {}),
});
const channelOf = (load: Load, stream?: MediaStream): Channel<Item> => ({
  source: itemOf(load, stream),
  picture: load.output?.picture !== false,
  muted: isSilent(load),
  effects: effectsOf(load),
  // An HLS EVENT playlist starts at its first segment; hls.js would start it at the live edge.
  startAt: load.startPosition ?? (load.eventStart ? 0 : undefined),
  speed: stream ? undefined : load.preferences?.speed,
  soundDelay: soundDelayOf(load),
  subtitleDelay: load.subtitleDelay,
  audioTrack: load.audioTrack ?? load.preferences?.audioLanguage,
  subtitleTrack: subtitleTrackOf(load),
});

// The player.

const player = Effect.runSync(
  createPlayer<Item>({
    effects: [nativeEffects, openDaw],
    elements: takeTappedElements(),
    // Core decides whether and when to try again.
    recover: false,
    // Chromium never plays tracks added to a stream it was given empty, so other tracks are another stream.
    resolve: ({ load, stream }) =>
      Effect.succeed(stream ? new MediaStream(stream.getTracks()) : addressOf(load)),
    // Both the relay and signed subtitle routes carry the upstream URL. A label can differ for the same file,
    // and one language can have several editions.
    subtitleIdentity: (path) => {
      const url = new URL(path, location.href);
      const isRelayed =
        url.origin === location.origin && /^\/api\/(relay|subtitles)\//.test(url.pathname);
      return (isRelayed && url.searchParams.get("url")) || undefined;
    },
    onChange: () => heed(),
    onError: (error) => console.warn("FX stopped", error),
    // It lives as long as the page.
  }).pipe(Scope.provide(Scope.makeUnsafe())),
);
/** What Core has it play. What comes next waits behind that in the player's queue, which loads it ahead. */
const channel = (): Channel<Item> | undefined => {
  const playing = player.mix.channels[CHANNEL];
  return playing?.queue ? { ...playing, source: playing.queue.entries[0] } : playing;
};
/** What the player says of that, and nothing while the last item still plays there. */
const now = () => {
  const heard = player.state.channels[CHANNEL];
  return heard?.next ? undefined : heard;
};
/**
 * Where it is. hls.js knows how long an item is before it goes to its place, and the player says 0 until then. A
 * picture of shared sound goes where that sound's clock is, and Core sends it no seek.
 */
const position = () =>
  (now() && player.time(CHANNEL)) || (channel()?.source?.load.follow ? 0 : goesTo);
const waiting = () => player.mix.channels[CHANNEL]?.queue?.entries[1];
/** The player has turned to what comes next: what Core has it play is over. */
const isOver = () => player.mix.channels[CHANNEL]?.queue?.currentIndex === 1;
/** What this Device said last, and when; once that is over, how it ended. The player forgets it. */
let last: { state: PlayerState; at: number } | undefined;
const subtitles = () => now()?.tracks.filter((track) => track.kind === "subtitle") ?? [];
const change = (wish: Channel<Item> | null) => player.change((mix) => edit(mix, CHANNEL, wish));
/** What lacked data 0.3 seconds after Next, as on a slow line. */
let late: string | undefined;
/** Pause means silence, but an echo would ring on. */
const hush = (isPaused = !!now()?.paused) => {
  const { muted, source } = channel() ?? {};
  if (!source) return;
  // The last item plays on unheard then, as a pause would ask for the next one again, and goes at once when that comes.
  const isLate = !!late && player.state.channels[CHANNEL]?.next?.id === late;
  const isHushed = isSilent(source.load) || isLate || (isPaused && fxActive(source.load.fx));
  if (muted !== isHushed) change({ muted: isHushed, fade: isLate ? 0.01 : undefined });
};
const start = () => {
  hush(false);
  void Effect.runFork(Effect.ignore(player.play(CHANNEL)));
};

/** Where the shared sound is. A picture that can't find that place only plays and pauses along. */
const clock = () => {
  const load = channel()?.source?.load;
  if (!load?.follow) return null;
  const sample = soundClock(load.follow.group);
  if (!sample) return null;
  // The clock comes on a connection of its own and tells of the last item for a moment, often of a place past this one's
  // end. Chromium's own HLS never comes back from there.
  if (changedAt !== undefined) {
    const isHere = Math.abs(sample.position - (load.startPosition ?? 0)) < 1;
    if (!isHere && performance.now() - changedAt < 2000) return null;
    changedAt = undefined;
  }
  const isBack = followed === load && ledTo > 1 && sample.position < 1;
  if (load === ready && !isBack && sample.position < 0) return null;
  followed = load;
  sharedSpeed = sample.speed || sharedSpeed;
  if (load.follow.timeline?.mapping === "unavailable") return { speed: sample.speed };
  // The next item's sound is about to begin, or just has, and this picture would go back to its own beginning before Core
  // stops it. After a seek to the start it does belong there.
  if (isBack && sample.speed && performance.now() - ledAt < 400) {
    if (!waiting()) return null;
    // Held still, it would have the player drop what it has ready. So it plays on until the load comes.
    return { ...sample, position: ledTo + ((performance.now() - ledAt) / 1000) * sample.speed };
  }
  ledTo = sample.position;
  ledAt = performance.now();
  return { ...sample, isAired: needsTimestamps(load) };
};

/**
 * What plays goes on until it is heard from its new address. Not in Safari out of sight: an iPhone lets no Web Audio begin
 * there, and iOS 27 ends a song that has to begin muted beside the one that plays.
 */
const isMoving = (load: Load) => {
  const { load: last, stream } = channel()?.source ?? {};
  return (
    now()?.status === "playing" &&
    !(document.hidden && "GestureEvent" in globalThis) &&
    !stream &&
    last?.playbackId === load.playbackId &&
    !(last.follow || load.follow || load.paused) &&
    needsWebAudio(load) &&
    !needsWebAudio(last)
  );
};

/** Plays this in the place of the last one, which stops at once. */
const put = (next: Channel<Item> | null) => {
  const load = next?.source?.load;
  streamError = null;
  sharedSpeed = undefined;
  changedAt = undefined;
  goesTo = next?.startAt ?? 0;
  if (load?.follow) {
    const isNext =
      followed?.follow?.group === load.follow.group && followed.playbackId !== load.playbackId;
    // A broadcast's clock tells its own time, whatever the last one's was.
    if (isNext && !needsTimestamps(load)) changedAt = performance.now();
  }
  if (!load || waiting()?.id !== load.playbackId) change(null);
  // It was loaded ahead, and a pause would have the player throw that away: what still plays goes on until this does.
  else if (load.follow) {
    ready = load;
    // The browser has stopped the last one, as in a page out of sight, and the next one would stand still with it.
    if (now()?.status === "paused") change(null);
    // Not in Safari: nobody could try whether an iPhone lets one song begin beside another.
  } else if (!isOver() && "GestureEvent" in globalThis) player.pause(CHANNEL);
  else if (!isOver()) {
    ready = load;
    setTimeout(() => {
      late = load.playbackId;
      hush();
    }, 300);
  }
  player.follow(CHANNEL, load?.follow ? clock : undefined);
  change(next);
  if (!load || load.follow) return;
  if (load.paused) player.pause(CHANNEL);
  else start();
};

// Core's commands.

const act = (command: PlaybackCommand) => {
  if (command.type === "next") {
    const { load } = command,
      item = channel()?.source;
    // A picture that nobody sees needn't be ready.
    if (!item || isOver() || (load.follow && document.hidden)) return;
    const next = itemOf({ ...load, audioSource: isSilent(load) ? undefined : load.audioSource });
    change({ queue: { ...emptyQueue, entries: [item, next], currentIndex: 0 } });
    return;
  }
  if (command.type === "load") {
    const { audioSource, output } = command;
    playbackId = command.playbackId;
    audioDelay = command.preferences?.audioDelay ?? 0;
    // A Device that only shows the picture doesn't fetch YouTube's separate sound.
    const load = { ...command, audioSource: isSilent(command) ? undefined : audioSource };
    if (isMoving(load)) {
      // Core waits to hear that this load plays, though nothing else is new.
      reported = "";
      change(channelOf(load));
    } else put(output && !output.picture && !output.sound ? null : channelOf(load));
    return;
  }
  if (command.type === "stop") {
    playbackId = null;
    put(null);
    return;
  }
  if (command.type === "volume") {
    player.set("main:volume", command.volume / 100);
    return;
  }
  // Core forgets what comes next with each of these, and sends it again if it still comes.
  if (waiting() && !isOver()) change({ source: channel()!.source });
  const playing = channel(),
    item = playing?.source;
  if (!item) return;
  const { load, stream } = item;
  const having = (changes: Partial<Load>): Item => ({ ...item, load: { ...load, ...changes } });
  switch (command.type) {
    case "follow": {
      const { compressor = load.compressor, fx = load.fx, tone, follow } = command;
      const source = having({ compressor, fx, tone, follow: follow ?? undefined });
      const next = {
        source,
        muted: isSilent(source.load),
        effects: effectsOf(source.load),
        soundDelay: soundDelayOf(source.load),
      };
      if (needsTimestamps(source.load) && !prefersHlsJs(load)) {
        // The browser's own HLS plays it, and has no timestamps.
        put({ ...playing, ...next });
        break;
      }
      change(next);
      if (!follow) sharedSpeed = undefined;
      player.follow(CHANNEL, follow ? clock : undefined);
      break;
    }
    case "compressor":
    case "fx": {
      const source = having({ [command.type]: command.settings });
      change({ source, effects: effectsOf(source.load) });
      break;
    }
    case "tone": {
      const source = having({ tone: command.tone });
      change({ source, effects: effectsOf(source.load) });
      break;
    }
    case "addSubtitle": {
      // The same file may be there already, under another name.
      const { title } = load.subtitles?.find(({ source }) => source === command.source) ?? command;
      change({ source: having({ subtitles: [...(load.subtitles ?? []), command] }) });
      const added = subtitles().findLastIndex(({ label }) => label === title);
      if (added >= 0) change({ subtitleTrack: added });
      break;
    }
    case "pause":
      if (command.paused) player.pause(CHANNEL);
      // It needs a new load, not a stale resume.
      else if (failure()) break;
      else if (now()?.paused && !load.follow && isLive(item))
        // It goes on where the stream is now, not where it was paused, and loads again for that.
        put({ ...playing, source: having({ paused: false }), startAt: undefined });
      else start();
      break;
    case "audioPause":
      player.pause(CHANNEL);
      break;
    case "seek": {
      if (stream) break;
      // The player would send the last item there while that still plays, so it ends first.
      if (player.state.channels[CHANNEL]?.next) {
        player.pause(CHANNEL);
        start();
      }
      const { duration = Infinity, status } = now() ?? {};
      const lastPlace = Math.max(0, duration - justBeforeEnd);
      // One more press on the way to the end, once it is over.
      if (status === "ended" && command.position >= lastPlace) break;
      // The player plays again after a seek, and what has ended starts over then: it ends by itself instead.
      goesTo = Math.min(command.position, lastPlace);
      player.seek(CHANNEL, goesTo);
      break;
    }
    case "speed":
      if (!stream) change({ speed: command.speed });
      break;
    case "track":
      if (command.kind === "audio") change({ audioTrack: command.index });
      else change({ subtitleTrack: trackAt(command.index) });
      break;
    case "audioDelay":
      audioDelay = command.delay;
      change({ soundDelay: soundDelayOf(load) });
      break;
    case "subtitleDelay":
      change({ subtitleDelay: command.delay });
      break;
  }
};

/** One command can change the mix twice, and is one report. */
let isActing = false;
const atOnce = (doing: () => void) => {
  isActing = true;
  try {
    doing();
  } finally {
    isActing = false;
  }
  heed();
};

export function play(command: PlaybackCommand) {
  if ("playbackId" in command && command.type !== "load" && command.playbackId !== playbackId)
    return;
  atOnce(() => act(command));
  if (command.type === "seek") tellTime();
}

// Direct capture uses the same channel, controls and PlayerState as URL playback.
// The session owns the tracks; replacing this load must not stop its capture.
export function attachStream(command: Load, stream: MediaStream) {
  const { liveOutput, output = liveOutput } = command;
  playbackId = command.playbackId;
  atOnce(() => {
    if (liveOutput) player.set("main:volume", liveOutput.volume / 100);
    put(channelOf({ ...command, output }, stream));
  });
}

export function streamChanged(id: string, stream: MediaStream, error?: string) {
  const item = channel()?.source;
  if (playbackId !== id || item?.stream !== stream) return;
  atOnce(() => {
    if (error) {
      streamError = error;
      player.pause(CHANNEL);
    } else change({ source: itemOf(item.load, stream) });
  });
}

// What Core hears.

const unavailable = "This didn't load. It may be gone, or in a form Couch can't play.";
let logged: AudioError | undefined;
const wordsOf = (error: AudioError | undefined) => {
  if (error?._tag !== "AudioPlaybackError") return error?.message ?? unavailable;
  const { cause, code = "unknown", reason, status } = error;
  // What a person reads names no code; this is asked again with every report.
  if (error !== logged)
    console.warn(`Playback failed: ${reason} ${code}${status ? ` HTTP ${status}` : ""}`);
  logged = error;
  if (status) return "The website refused to send this. Try again.";
  // SRC_NOT_SUPPORTED also covers HTTP/DNS failures before any media was read.
  if (code === "MEDIA_ERR_SRC_NOT_SUPPORTED") return cause || unavailable;
  if (code.startsWith("MEDIA_"))
    return cause || "This doesn't play here. Try it on another device.";
  // Every window shows the error, so it names this Device.
  if (reason === "unsupported")
    return `${localDeviceName() ?? "This device"} can't play this format. Play it on another device.`;
  if (reason === "network") return unavailable;
  return "The website stopped sending this. Try again.";
};
const failure = () => streamError ?? (now()?.status === "failed" ? wordsOf(now()?.error) : null);

/** What it had read could not be played. Chromium also says "not supported" of that, as of an address it can't reach. */
const isBroken = (item: Item) => {
  const { error, status } = now() ?? {};
  return (
    status === "failed" &&
    isKnown(item) &&
    error?._tag === "AudioPlaybackError" &&
    error.status === undefined &&
    error.reason !== "network"
  );
};

/** A station, or a stream with no end. */
const isLive = ({ load, stream }: Item) => !stream && !!(load.radio || load.mpegts || now()?.live);
/** Whether its media has said what it is. Until then it loads, also while it is paused. */
const isKnown = (item: Item) =>
  !!item.stream || now()?.duration !== undefined || now()?.live !== undefined;

const statusOf = (item: Item | undefined): PlayerState["status"] => {
  if (!playbackId) return "idle";
  if (failure()) return "error";
  if (!item || !isKnown(item)) return "loading";
  const status = now()?.status;
  if (status === "playing" || status === "paused" || status === "ended") return status;
  // Until the tap it goes on without its sound, where the browser allows that, unless this Device has only that.
  return now()?.without.includes("sound") ? "playing" : "loading";
};

const only = (kind: "audio" | "video"): MediaTrack => ({
  id: kind,
  index: 0,
  kind,
  label: kind === "audio" ? "Audio" : "Video",
  language: "",
  selected: true,
});
const tracksOf = ({ load, stream }: Item): MediaTrack[] => {
  const offered = (now()?.tracks ?? []).map((track): MediaTrack => ({
    ...track,
    id: `${track.kind}-${track.index}`,
    language: track.language ?? "",
  }));
  const captured = stream?.getTracks().map((track, index): MediaTrack => {
    const plain = only(track.kind === "audio" ? "audio" : "video");
    return { ...plain, id: track.id, index, label: track.label || plain.label };
  });
  const renditions = offered.filter((track) => track.kind === "audio");
  const sound = renditions.length ? renditions : [only("audio")];
  return [
    ...(captured ?? [...(now()?.picture ? [only("video")] : []), ...(isSilent(load) ? [] : sound)]),
    ...offered.filter((track) => track.kind === "subtitle"),
  ];
};

const isUnmapped = (follow: Follow) =>
  follow.timeline?.mapping === "unavailable" || !!now()?.without.includes("clock");
const timelineOf = (item: Item, follow: Follow): PlayerState["timeline"] => {
  if (isUnmapped(follow))
    return {
      mapping: "unavailable",
      error:
        "This browser can't keep the picture in step with the sound. Try another browser or device.",
    };
  return isKnown(item) ? { mapping: needsTimestamps(item.load) ? "hls" : "media" } : undefined;
};

const state = (): PlayerState => {
  if (isOver() && last) {
    const { duration, position, speed: rate = 1, status } = last.state;
    if (status === "ended") return last.state;
    // Core looks into an end that comes too early.
    const at = positionAt({ position, at: last.at, rate, duration }, Date.now());
    return { ...last.state, status: "ended", buffering: false, position: at };
  }
  const { soundDelay = 0, source: item, speed = 1, subtitleDelay = 0 } = channel() ?? {};
  const { audioSource, follow, output, radio } = item?.load ?? {};
  const { buffering = false, duration } = now() ?? {};
  const isApart = !!audioSource && !follow && output?.picture !== false;
  return {
    playbackId,
    status: statusOf(item),
    buffering,
    position: position(),
    duration: radio ? null : (duration ?? null),
    volume: Math.round((player.mix.outputs?.main?.volume ?? 1) * 100),
    seekable: duration !== undefined,
    error: failure(),
    broken: (item && isBroken(item)) || undefined,
    cantMix: now()?.without.includes("mixing") || undefined,
    speed: (follow && sharedSpeed) || speed,
    tracks: item && isKnown(item) ? tracksOf(item) : [],
    // Only sound that comes apart from its picture moves against it.
    audioDelay: isApart ? soundDelay : undefined,
    subtitleDelay,
    ...(item && follow ? { timeline: timelineOf(item, follow) } : {}),
  };
};

let report: ((state: PlayerState) => void) | undefined;
let reportedAt = 0;
let reported = "";
const send = (hasMoved = false) => {
  if (!report) return;
  const current = state(),
    next = JSON.stringify({ ...current, position: undefined });
  last = { state: current, at: Date.now() };
  // Position alone reports on ticks and seeks.
  if (next === reported && !hasMoved) return;
  reported = next;
  reportedAt = performance.now();
  report(current);
};

// What this Device shows and tells of it.

/** The time of what plays here, for the controls. */
const localTime = new (class extends EventTarget {
  get currentTime() {
    return isOver() ? state().position : position();
  }
})();
setLocalMedia(() => {
  const item = channel()?.source;
  // A capture has no programme time to show.
  return playbackId && item && !item.stream ? { playbackId, media: localTime } : null;
});
const tellTime = () => {
  localTime.dispatchEvent(new Event("timeupdate"));
  send(true);
};
/** The timeline's loaded part, only for media that seeks. */
const showLoaded = () =>
  setBuffered(
    playbackId && now()?.duration !== undefined
      ? { playbackId, end: player.loaded(CHANNEL) }
      : null,
  );

const fxProblems: Record<string, string> = {
  unsupported: "This browser can't run FX here, so this item plays without it.",
  // The compressor rests, too.
  "too-slow": "This device is too slow for these effects, so this item plays without them.",
};
let fxProblem: string | undefined;
const tellFxProblem = () => {
  const problem = now()?.effectsProblem;
  if (problem && problem !== fxProblem)
    failed(
      fxProblems[problem] ?? "FX couldn't run in this browser, so this item plays without it.",
    );
  fxProblem = problem;
};
const describe = () => {
  const item = channel()?.source,
    follow = item?.load.follow;
  setHere(
    playbackId && item
      ? {
          playbackId,
          unaligned: !!follow && isUnmapped(follow),
          cantRunFx: !isOpenDawSupported(),
          throughWebAudio: isKnown(item) && now()?.url === undefined,
        }
      : null,
  );
};

/** Tells everyone what is new about the channel. */
const heed = () => {
  if (isActing) return;
  // The next one can't play, and the player went back to the last one. By itself it tells Core why.
  if (ready && waiting()?.id === playbackId) {
    const next = channelOf(ready);
    return atOnce(() => {
      change(null);
      put(next);
    });
  }
  // It waits for Core's word: what comes next may have changed.
  if (isOver() && !now()?.paused) player.pause(CHANNEL);
  hush();
  describe();
  reportBehind({ picture: !!channel()?.source?.load.follow && !!now()?.buffering });
  setPlayerBlocked(now()?.status === "blocked");
  tellFxProblem();
  showLoaded();
  send();
};

/** The player doesn't tell of the time. */
const watchTime = () => {
  let last = 0;
  return setInterval(() => {
    const time = player.time(CHANNEL);
    showLoaded();
    if (time === last) return;
    last = time;
    localTime.dispatchEvent(new Event("timeupdate"));
    if (performance.now() - reportedAt > 1000) send(true);
  }, 250);
};

// Reports go to Core while connected. Core listens only to the tab it chose to play.
export function connectRenderer(listener: (state: PlayerState) => void) {
  report = listener;
  reported = "";
  send();
  const watching = watchTime();
  return () => {
    clearInterval(watching);
    report = undefined;
    play({ type: "stop" });
  };
}

/** Shows the picture inside `parent` (a React 19 ref callback). It plays on while it moves. */
export const renderInto = (parent: HTMLElement | null) =>
  parent ? player.show(CHANNEL, parent) : undefined;

// The Couch app is usually a screen. Its first HLS start would otherwise wait for hls.js to load and evaluate.
// A failed preload stays quiet: that first start imports it again and reports the error.
if (window.couchApp) requestIdleCallback(() => void import("hls.js").catch(() => {}));
