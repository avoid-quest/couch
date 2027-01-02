import type { AudioError } from "@avoid.quest/media";
import { nativeEffects } from "@avoid.quest/media/effects";
import { isOpenDawSupported, openDaw } from "@avoid.quest/media/opendaw";
import {
  createPlayer,
  edit,
  type Channel,
  type ResolvedSource,
} from "@avoid.quest/media/player";
import { emptyQueue } from "@avoid.quest/media/queue";
import { positionAt } from "@avoid.quest/media/sync";
import { Effect, Scope } from "effect";

import { fxActive } from "../../shared/fx";
import type {
  ExternalSubtitle,
  Follow,
  MediaTrack,
  PlaybackCommand,
  PlayerState,
} from "../../shared/protocol";
import { toneBands } from "../../shared/tone";
import { ignore } from "../ignore";
import { logWarning } from "../log";
import { failed } from "../toasts";
import { reportBehind } from "./behind";
import { setBuffered, setLocalMedia } from "./buffered";
import { localDeviceName } from "./device-id";
import { setHere } from "./here";
import { takeTappedElements } from "./parts";
import { soundClock } from "./sound-clock";
import { setPlayerBlocked } from "./tap-to-hear";

type Load = Extract<PlaybackCommand, { type: "load" }>;
type Item = {
  id: string;
  load: Load;
  stream?: MediaStream;
  trackIds?: string[];
};
const CHANNEL = "playback";
const justBeforeEnd = 0.2;

let playbackId: string | null = null;
let streamError: string | null = null;
let sharedSpeed: number | undefined;
let followed: Load | undefined;
let changedAt: number | undefined;
let ledTo = 0;
let ledAt = 0;
let ready: Load | undefined;
let audioDelay = 0;
let goesTo = 0;

const isSilent = ({ follow, output }: Load) =>
  !!follow || output?.sound === false;
const needsTimestamps = ({ follow, mpegts }: Load) =>
  !mpegts && (follow?.timeline?.kind === "source-pts" || !!follow?.pts);
const prefersHlsJs = (load: Load) =>
  needsTimestamps(load) ||
  new URL(load.source, location.href).origin === location.origin;
const subtitleFile = ({ source, title, language }: ExternalSubtitle) => ({
  url: source,
  label: title,
  language,
});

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
  protocol: load.mpegts
    ? "mpegts"
    : needsTimestamps(load) || load.hls
      ? "hls"
      : undefined,
  live: load.radio,
  cors:
    !!window.couchApp &&
    new URL(load.source, location.href).hostname.endsWith(".googlevideo.com"),
  hls: prefersHlsJs(load) ? ["hls.js", "native"] : ["native", "hls.js"],
  startQuality: "highest",
  subtitles: load.subtitles?.map(subtitleFile),
  hlsConfig: {
    enableCEA708Captions: !load.subtitles?.length,
    fragLoadPolicy,
    errorPenaltyExpireMs: 10_000,
  },
  mpegtsConfig: { liveBufferLatencyChasing: !load.follow },
});

const effectsOf = (load: Load): Channel["effects"] => {
  const { compressor, fx, liveSourceId, tone } = load;
  if (liveSourceId || isSilent(load)) return [];
  return [
    ...(compressor
      ? [{ ...compressor, id: "compressor", type: "nativeCompressor" as const }]
      : []),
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

const soundDelayOf = ({ follow }: Load) => (follow ? 0 : audioDelay);
const trackAt = (index: number) => (index < 0 ? undefined : index);
const subtitleTrackOf = ({ preferences, subtitleTrack }: Load) => {
  if (subtitleTrack !== undefined) return trackAt(subtitleTrack);
  return preferences?.subtitles === "off"
    ? undefined
    : preferences?.subtitleLanguage;
};

const needsWebAudio = ({ compressor, fx, tone }: Load) =>
  !!compressor?.enabled || fxActive(fx) || !!tone;

const itemOf = (load: Load, stream?: MediaStream): Item => ({
  id: load.playbackId,
  load,
  ...(stream
    ? { stream, trackIds: stream.getTracks().map((track) => track.id) }
    : {}),
});
const channelOf = (load: Load, stream?: MediaStream): Channel<Item> => ({
  source: itemOf(load, stream),
  picture: load.output?.picture !== false,
  muted: isSilent(load),
  effects: effectsOf(load),
  startAt: load.startPosition ?? (load.eventStart ? 0 : undefined),
  speed: stream ? undefined : load.preferences?.speed,
  soundDelay: soundDelayOf(load),
  subtitleDelay: load.subtitleDelay,
  audioTrack: load.audioTrack ?? load.preferences?.audioLanguage,
  subtitleTrack: subtitleTrackOf(load),
});

const player = Effect.runSync(
  createPlayer<Item>({
    effects: [nativeEffects, openDaw],
    elements: takeTappedElements(),
    recover: false,
    resolve: ({ load, stream }) =>
      Effect.succeed(
        stream ? new MediaStream(stream.getTracks()) : addressOf(load)
      ),
    subtitleIdentity: (path) => {
      const url = new URL(path, location.href);
      const isRelayed =
        url.origin === location.origin &&
        /^\/api\/(?:relay|subtitles)\//u.test(url.pathname);
      return (isRelayed && url.searchParams.get("url")) || undefined;
    },
    onChange: () => heed(),
    onError: (error) => logWarning("FX stopped", error),
  }).pipe(Scope.provide(Scope.makeUnsafe()))
);
const channel = (): Channel<Item> | undefined => {
  const playing = player.mix.channels[CHANNEL];
  return playing?.queue
    ? { ...playing, source: playing.queue.entries[0] }
    : playing;
};
const now = () => {
  const heard = player.state.channels[CHANNEL];
  return heard?.next ? undefined : heard;
};
const position = () =>
  (now() && player.time(CHANNEL)) ||
  (channel()?.source?.load.follow ? 0 : goesTo);
const waiting = () => player.mix.channels[CHANNEL]?.queue?.entries[1];
const isOver = () => player.mix.channels[CHANNEL]?.queue?.currentIndex === 1;
let last: { state: PlayerState; at: number } | undefined;
const subtitles = () =>
  now()?.tracks.filter((track) => track.kind === "subtitle") ?? [];
const change = (wish: Channel<Item> | null) =>
  player.change((mix) => edit(mix, CHANNEL, wish));
let late: string | undefined;
const hush = (isPaused = !!now()?.paused) => {
  const { muted, source } = channel() ?? {};
  if (!source) return;
  const isLate = !!late && player.state.channels[CHANNEL]?.next?.id === late;
  const isHushed =
    isSilent(source.load) || isLate || (isPaused && fxActive(source.load.fx));
  if (muted !== isHushed)
    change({ muted: isHushed, fade: isLate ? 0.01 : undefined });
};
const start = () => {
  hush(false);
  void Effect.runFork(Effect.ignore(player.play(CHANNEL)));
};

const isWaitingForChange = (samplePosition: number, startPosition?: number) => {
  if (changedAt === undefined) return false;
  const isHere = Math.abs(samplePosition - (startPosition ?? 0)) < 1;
  if (!isHere && performance.now() - changedAt < 2000) return true;
  changedAt = undefined;
  return false;
};

const clock = () => {
  const load = channel()?.source?.load;
  if (!load?.follow) return null;
  const sample = soundClock(load.follow.group);
  if (!sample || isWaitingForChange(sample.position, load.startPosition))
    return null;
  const isBack = followed === load && ledTo > 1 && sample.position < 1;
  if (load === ready && !isBack && sample.position < 0) return null;
  followed = load;
  sharedSpeed = sample.speed || sharedSpeed;
  if (load.follow.timeline?.mapping === "unavailable")
    return { speed: sample.speed };
  if (isBack && sample.speed && performance.now() - ledAt < 400) {
    if (!waiting()) return null;
    return {
      ...sample,
      position: ledTo + ((performance.now() - ledAt) / 1000) * sample.speed,
    };
  }
  ledTo = sample.position;
  ledAt = performance.now();
  return { ...sample, isAired: needsTimestamps(load) };
};

const isMoving = (load: Load) => {
  const { load: before, stream } = channel()?.source ?? {};
  return (
    now()?.status === "playing" &&
    !(document.hidden && "GestureEvent" in globalThis) &&
    !stream &&
    before?.playbackId === load.playbackId &&
    !(before.follow || load.follow || load.paused) &&
    needsWebAudio(load) &&
    !needsWebAudio(before)
  );
};

const preparePut = (load: Load | undefined) => {
  if (!load || waiting()?.id !== load.playbackId) {
    change(null);
    return;
  }
  if (load.follow) {
    ready = load;
    if (now()?.status === "paused") change(null);
    return;
  }
  if (isOver()) return;
  if ("GestureEvent" in globalThis) {
    player.pause(CHANNEL);
    return;
  }
  ready = load;
  setTimeout(() => {
    late = load.playbackId;
    hush();
  }, 300);
};

const put = (next: Channel<Item> | null) => {
  const load = next?.source?.load;
  streamError = null;
  sharedSpeed = undefined;
  changedAt = undefined;
  goesTo = next?.startAt ?? 0;
  if (
    load?.follow &&
    followed?.follow?.group === load.follow.group &&
    followed.playbackId !== load.playbackId &&
    !needsTimestamps(load)
  )
    changedAt = performance.now();
  preparePut(load);
  player.follow(CHANNEL, load?.follow ? clock : undefined);
  change(next);
  if (!load || load.follow) return;
  if (load.paused) player.pause(CHANNEL);
  else start();
};

const actNext = (load: Load) => {
  const item = channel()?.source;
  if (!item || isOver() || (load.follow && document.hidden)) return;
  const next = itemOf({
    ...load,
    audioSource: isSilent(load) ? undefined : load.audioSource,
  });
  change({
    queue: { ...emptyQueue, entries: [item, next], currentIndex: 0 },
  });
};

const actLoad = (command: Load) => {
  const { audioSource, output } = command;
  playbackId = command.playbackId;
  audioDelay = command.preferences?.audioDelay ?? 0;
  const load = {
    ...command,
    audioSource: isSilent(command) ? undefined : audioSource,
  };
  if (isMoving(load)) {
    reported = "";
    change(channelOf(load));
  } else
    put(output && !output.picture && !output.sound ? null : channelOf(load));
};

const withLoad = (item: Item, changes: Partial<Load>): Item => ({
  ...item,
  load: { ...item.load, ...changes },
});

const actFollow = (
  command: Extract<PlaybackCommand, { type: "follow" }>,
  playing: Channel<Item>,
  item: Item
) => {
  const { load } = item;
  const { compressor = load.compressor, fx = load.fx, tone, follow } = command;
  const source = withLoad(item, {
    compressor,
    fx,
    tone,
    follow: follow ?? undefined,
  });
  const next = {
    source,
    muted: isSilent(source.load),
    effects: effectsOf(source.load),
    soundDelay: soundDelayOf(source.load),
  };
  if (needsTimestamps(source.load) && !prefersHlsJs(load)) {
    put({ ...playing, ...next });
    return;
  }
  change(next);
  if (!follow) sharedSpeed = undefined;
  player.follow(CHANNEL, follow ? clock : undefined);
};

const actAddSubtitle = (
  command: Extract<PlaybackCommand, { type: "addSubtitle" }>,
  item: Item
) => {
  const { load } = item;
  const { title } =
    load.subtitles?.find(({ source }) => source === command.source) ?? command;
  change({
    source: withLoad(item, { subtitles: [...(load.subtitles ?? []), command] }),
  });
  const added = subtitles().findLastIndex(({ label }) => label === title);
  if (added >= 0) change({ subtitleTrack: added });
};

const actPause = (paused: boolean, playing: Channel<Item>, item: Item) => {
  if (paused) {
    player.pause(CHANNEL);
    return;
  }
  if (failure()) return;
  if (now()?.paused && !item.load.follow && isLive(item))
    put({
      ...playing,
      source: withLoad(item, { paused: false }),
      startAt: undefined,
    });
  else start();
};

const actSeek = (targetPosition: number, stream?: MediaStream) => {
  if (stream) return;
  if (player.state.channels[CHANNEL]?.next) {
    player.pause(CHANNEL);
    start();
  }
  const { duration = Infinity, status } = now() ?? {};
  const lastPlace = Math.max(0, duration - justBeforeEnd);
  if (status === "ended" && targetPosition >= lastPlace) return;
  goesTo = Math.min(targetPosition, lastPlace);
  player.seek(CHANNEL, goesTo);
};

const actOnItem = (
  command: Exclude<
    PlaybackCommand,
    { type: "next" | "load" | "stop" | "volume" }
  >,
  playing: Channel<Item>,
  item: Item
) => {
  switch (command.type) {
    case "follow":
      actFollow(command, playing, item);
      break;
    case "compressor":
    case "fx": {
      const source = withLoad(item, { [command.type]: command.settings });
      change({ source, effects: effectsOf(source.load) });
      break;
    }
    case "tone": {
      const source = withLoad(item, { tone: command.tone });
      change({ source, effects: effectsOf(source.load) });
      break;
    }
    case "addSubtitle":
      actAddSubtitle(command, item);
      break;
    case "pause":
      actPause(command.paused, playing, item);
      break;
    case "audioPause":
      player.pause(CHANNEL);
      break;
    case "seek":
      actSeek(command.position, item.stream);
      break;
    case "speed":
      if (!item.stream) change({ speed: command.speed });
      break;
    case "track":
      change(
        command.kind === "audio"
          ? { audioTrack: command.index }
          : { subtitleTrack: trackAt(command.index) }
      );
      break;
    case "audioDelay":
      audioDelay = command.delay;
      change({ soundDelay: soundDelayOf(item.load) });
      break;
    case "subtitleDelay":
      change({ subtitleDelay: command.delay });
      break;
  }
};

const act = (command: PlaybackCommand) => {
  if (command.type === "next") return actNext(command.load);
  if (command.type === "load") return actLoad(command);
  if (command.type === "stop") {
    playbackId = null;
    put(null);
    return;
  }
  if (command.type === "volume") {
    player.set("main:volume", command.volume / 100);
    return;
  }
  const queued = waiting() && !isOver() ? channel() : undefined;
  if (queued) change({ source: queued.source });
  const playing = channel(),
    item = playing?.source;
  if (playing && item) actOnItem(command, playing, item);
};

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
  if (
    "playbackId" in command &&
    command.type !== "load" &&
    command.playbackId !== playbackId
  )
    return;
  atOnce(() => act(command));
  if (command.type === "seek") tellTime();
}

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

const unavailable =
  "This didn't load. It may be gone, or in a form Couch can't play.";
let logged: AudioError | undefined;
const wordsOf = (error: AudioError | undefined) => {
  if (error?._tag !== "AudioPlaybackError")
    return error?.message ?? unavailable;
  const { cause, code = "unknown", reason, status } = error;
  if (error !== logged)
    logWarning(
      `Playback failed: ${reason} ${code}${status ? ` HTTP ${status}` : ""}`
    );
  logged = error;
  if (status) return "The website refused to send this. Try again.";
  if (code === "MEDIA_ERR_SRC_NOT_SUPPORTED") return cause || unavailable;
  if (code.startsWith("MEDIA_"))
    return cause || "This doesn't play here. Try it on another device.";
  if (reason === "unsupported")
    return `${localDeviceName() ?? "This device"} can't play this format. Play it on another device.`;
  if (reason === "network") return unavailable;
  return "The website stopped sending this. Try again.";
};
const failure = () =>
  streamError ?? (now()?.status === "failed" ? wordsOf(now()?.error) : null);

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

const isLive = ({ load, stream }: Item) =>
  !stream && !!(load.radio || load.mpegts || now()?.live);
const isKnown = (item: Item) =>
  !!item.stream || now()?.duration !== undefined || now()?.live !== undefined;

const statusOf = (item: Item | undefined): PlayerState["status"] => {
  if (!playbackId) return "idle";
  if (failure()) return "error";
  if (!item || !isKnown(item)) return "loading";
  const status = now()?.status;
  if (status === "playing" || status === "paused" || status === "ended")
    return status;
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
    ...(captured ?? [
      ...(now()?.picture ? [only("video")] : []),
      ...(isSilent(load) ? [] : sound),
    ]),
    ...offered.filter((track) => track.kind === "subtitle"),
  ];
};

const isUnmapped = (follow: Follow) =>
  follow.timeline?.mapping === "unavailable" ||
  !!now()?.without.includes("clock");
const timelineOf = (item: Item, follow: Follow): PlayerState["timeline"] => {
  if (isUnmapped(follow))
    return {
      mapping: "unavailable",
      error:
        "This browser can't keep the picture in step with the sound. Try another browser or device.",
    };
  return isKnown(item)
    ? { mapping: needsTimestamps(item.load) ? "hls" : "media" }
    : undefined;
};

const endedState = (previous: {
  state: PlayerState;
  at: number;
}): PlayerState => {
  const {
    duration,
    position: lastPosition,
    speed: rate = 1,
    status,
  } = previous.state;
  if (status === "ended") return previous.state;
  const at = positionAt(
    { position: lastPosition, at: previous.at, rate, duration },
    Date.now()
  );
  return { ...previous.state, status: "ended", buffering: false, position: at };
};

const currentVolume = () =>
  Math.round((player.mix.outputs?.main?.volume ?? 1) * 100);

const separateAudioDelay = (load: Load | undefined, soundDelay: number) =>
  load?.audioSource && !load.follow && load.output?.picture !== false
    ? soundDelay
    : undefined;

const cantMixFlag = () => now()?.without.includes("mixing") || undefined;

const followTimeline = (item: Item | undefined) =>
  item?.load.follow ? { timeline: timelineOf(item, item.load.follow) } : {};

const activeTracks = (item: Item | undefined) =>
  item && isKnown(item) ? tracksOf(item) : [];

const brokenFlag = (item: Item | undefined) =>
  (item && isBroken(item)) || undefined;

const activeSpeed = (load: Load | undefined, speed: number) =>
  (load?.follow && sharedSpeed) || speed;

const state = (): PlayerState => {
  if (isOver() && last) return endedState(last);
  const {
    soundDelay = 0,
    source: item,
    speed = 1,
    subtitleDelay = 0,
  } = channel() ?? {};
  const load = item?.load;
  const { buffering = false, duration } = now() ?? {};
  return {
    playbackId,
    status: statusOf(item),
    buffering,
    position: position(),
    duration: load?.radio ? null : (duration ?? null),
    volume: currentVolume(),
    seekable: duration !== undefined,
    error: failure(),
    broken: brokenFlag(item),
    cantMix: cantMixFlag(),
    speed: activeSpeed(load, speed),
    tracks: activeTracks(item),
    audioDelay: separateAudioDelay(load, soundDelay),
    subtitleDelay,
    ...followTimeline(item),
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
  if (next === reported && !hasMoved) return;
  reported = next;
  reportedAt = performance.now();
  report(current);
};

const localTime = new (class extends EventTarget {
  get currentTime() {
    return isOver() ? state().position : position();
  }
})();
setLocalMedia(() => {
  const item = channel()?.source;
  return playbackId && item && !item.stream
    ? { playbackId, media: localTime }
    : null;
});
const tellTime = () => {
  localTime.dispatchEvent(new Event("timeupdate"));
  send(true);
};
const showLoaded = () =>
  setBuffered(
    playbackId && now()?.duration !== undefined
      ? { playbackId, end: player.loaded(CHANNEL) }
      : null
  );

const fxProblems: Record<string, string> = {
  unsupported: "This browser can't run FX here, so this item plays without it.",
  "too-slow":
    "This device is too slow for these effects, so this item plays without them.",
};
let fxProblem: string | undefined;
const tellFxProblem = () => {
  const problem = now()?.effectsProblem;
  if (problem && problem !== fxProblem)
    failed(
      fxProblems[problem] ??
        "FX couldn't run in this browser, so this item plays without it."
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
      : null
  );
};

const heed = () => {
  if (isActing) return;
  if (ready && waiting()?.id === playbackId) {
    const next = channelOf(ready);
    return atOnce(() => {
      change(null);
      put(next);
    });
  }
  if (isOver() && !now()?.paused) player.pause(CHANNEL);
  hush();
  describe();
  reportBehind({
    picture: !!channel()?.source?.load.follow && !!now()?.buffering,
  });
  setPlayerBlocked(now()?.status === "blocked");
  tellFxProblem();
  showLoaded();
  send();
};

const watchTime = () => {
  let lastTime = 0;
  return setInterval(() => {
    const time = player.time(CHANNEL);
    showLoaded();
    if (time === lastTime) return;
    lastTime = time;
    localTime.dispatchEvent(new Event("timeupdate"));
    if (performance.now() - reportedAt > 1000) send(true);
  }, 250);
};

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

export const renderInto = (parent: HTMLElement | null) =>
  parent ? player.show(CHANNEL, parent) : undefined;

if (window.couchApp)
  requestIdleCallback(() => void import("@videojs/hlsjs-video").catch(ignore));
