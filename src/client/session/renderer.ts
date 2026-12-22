import { createCompressor, type CompressorSettings } from "@avoid.quest/media/effects";
import {
  canRouteThroughWebAudio,
  createMediaEngine,
  findTrackByLanguage,
  isHlsUrl,
} from "@avoid.quest/media/playback";
import {
  createOpenDawInsert,
  isOpenDawSupported,
  type OpenDawInsert,
} from "@avoid.quest/media/opendaw";
import { bufferedEnd, playsVp9 as probeVp9 } from "@avoid.quest/media/video";
import type { AudioPlaybackError } from "@avoid.quest/media";
import { Effect, Exit, Scope } from "effect";
import type {
  ExternalSubtitle,
  Follow,
  MediaTrack,
  PlaybackCommand,
  PlayerState,
} from "../../shared/protocol";
import { soundClock } from "./sendspin";
import { localDeviceName } from "./device-id";
import { setBuffered, setLocalMedia } from "./buffered";
import { setPictureMapping } from "./picture-mapping";
import { reportBehind } from "./behind";
import { fxActive, type FxSettings } from "../../shared/fx";

// Every Device plays what its Core sends it (#644 ticket 6): the Device fetches the source
// itself. URLs play in <video> through kit's media engine; YouTube's separate audio in an <audio>
// that follows the video. Couch-hosted HLS tries hls.js first, and cross-origin HLS the browser's
// own, because its segments may not allow CORS. A picture of a synced Playback plays muted and
// follows the Sendspin clock instead of Core's transport commands (ticket 11).
const createVideo = () => {
  const element = document.createElement("video");
  element.playsInline = true;
  element.style.cssText = "width: 100%; height: 100%; object-fit: contain";
  return element;
};
let video = createVideo();
let audio = document.createElement("audio");
let processing: {
  context: AudioContext;
  graph: ReturnType<typeof createCompressor>;
  fx: { insert: OpenDawInsert; scope: Scope.Closeable };
  // Last before the speakers, so muting silences FX's tails and volume never drives its dynamics.
  level: GainNode;
  source: MediaElementAudioSourceNode;
} | null = null;
const holder = document.createElement("div");
holder.hidden = true;
holder.append(video, audio);

let playbackId: string | null = null;
let generation = 0;
let followGeneration = 0;
let loading: Extract<PlaybackCommand, { type: "load" }> | null = null;
let mediaStream: MediaStream | null = null;
let ready = false;
let stalled = false;
let audioStalled = false;
let heldForAudio = false;
let failure: string | null = null;
let volume = 1;
let audioDelay = 0;
let subtitleDelay = 0;
let blocked = false;
let following: Follow | null = null;
let unfollow: (() => void) | null = null;
let report: ((state: PlayerState) => void) | undefined;
let reportedAt = 0;
let reported = "";
const blockedListeners = new Set<(blocked: boolean) => void>();
const fxProblemListeners = new Set<(problem: string) => void>();

// Chromium plays YouTube's VP9 (#644 ticket 1); other engines get H.264.
export const playsVp9 = probeVp9((type) => video.canPlayType(type));

const split = () => audio.hasAttribute("src");
// A station, or a stream with no end (the engine reports a live window as endless).
const live = () => !!loading?.radio || !!loading?.mpegts || video.duration === Infinity;
const waiting = () => (stalled && !video.paused) || heldForAudio;
// Both the relay and signed subtitle routes carry the upstream URL. A label
// can differ for the same file, and one language can have several editions.
const subtitleSource = (path: string) => {
  const url = new URL(path, location.href);
  return url.origin === location.origin && /^\/api\/(relay|subtitles)\//.test(url.pathname)
    ? url.searchParams.get("url")
    : null;
};
// The track to start with: the one chosen on another Device (#644 ticket 9), or the profile's language.
const preferredSubtitle = (command: NonNullable<typeof loading>) =>
  command.subtitleTrack ??
  (command.preferences?.subtitles === "off" ? -1 : command.preferences?.subtitleLanguage);
const tracks = (): MediaTrack[] => {
  if (!playbackId || !ready) return [];
  const captured = mediaStream?.getTracks().map((track, index): MediaTrack => ({
    id: track.id || `${track.kind}-${index}`,
    index,
    kind: track.kind as "audio" | "video",
    label: track.label || (track.kind === "audio" ? "Audio" : "Video"),
    language: "",
    selected: true,
  }));
  const picture: MediaTrack[] =
    video.videoWidth && loading?.output?.picture !== false
      ? [{ id: "video", index: 0, kind: "video", label: "Video", language: "", selected: true }]
      : [];
  const offered = engine.player.getSnapshot().tracks.map((track): MediaTrack => ({
    id: `${track.kind}-${track.index}`,
    ...track,
    language: track.language ?? "",
  }));
  const renditions = offered.filter((track) => track.kind === "audio");
  const sound: MediaTrack[] =
    loading?.output?.sound === false || following
      ? []
      : renditions.length
        ? renditions
        : [{ id: "audio", index: 0, kind: "audio", label: "Audio", language: "", selected: true }];
  return [
    ...(captured ?? [...picture, ...sound]),
    ...offered.filter((track) => track.kind === "subtitle"),
  ];
};
const state = (): PlayerState => ({
  playbackId,
  status: !playbackId
    ? "idle"
    : failure
      ? "error"
      : video.ended
        ? "ended"
        : !ready || waiting()
          ? "loading"
          : video.paused
            ? "paused"
            : "playing",
  buffering: waiting(),
  position: video.currentTime,
  duration:
    Number.isFinite(video.duration) && !loading?.radio && !loading?.mpegts && !mediaStream
      ? video.duration
      : null,
  volume: Math.round(volume * 100),
  seekable: Number.isFinite(video.duration) && !loading?.mpegts && !mediaStream,
  error: failure,
  // Clock corrections are renderer work, never a new programme speed.
  speed: mediaStream ? 1 : video.defaultPlaybackRate,
  tracks: tracks(),
  // Content delay is implemented by the separate audio element only.
  audioDelay: split() && !following && !mediaStream ? audioDelay : undefined,
  subtitleDelay,
  ...(following
    ? {
        timeline: !canMapClock()
          ? {
              mapping: "unavailable" as const,
              error:
                "This browser cannot align this picture with the shared sound. Try another browser or device.",
            }
          : sourcePts() && sourceTime() !== "ready"
            ? undefined
            : { mapping: sourcePts() ? ("hls" as const) : ("media" as const) },
      }
    : {}),
});
const send = (positionChanged = false) => {
  if (!report) return;
  const current = state(),
    next = JSON.stringify({ ...current, position: undefined });
  // Chromium queues each subtitle mode change. Position alone reports on ticks and seeks.
  if (next === reported && !positionChanged) return;
  reported = next;
  reportedAt = performance.now();
  report(current);
};
// Synced sound's player waits for a tap too (#644 ticket 10); this unlocks it.
let unlockSound: (() => void) | null = null;
const notify = () => {
  for (const listener of blockedListeners) listener(blocked || !!unlockSound);
};
const setBlocked = (value: boolean) => {
  if (blocked === value) return;
  blocked = value;
  notify();
};
export function waitForTap(unlock: (() => void) | null) {
  unlockSound = unlock;
  notify();
}
// A browser that wants a gesture before sound plays the picture muted and asks for a tap.
// The engine may be handing the source to another decoder, which would play on after the element's own pause.
const pauseVideo = () => {
  if (mediaStream) video.pause();
  else engine.player.pause();
};
const askForTap = (element: HTMLMediaElement) => {
  setBlocked(true);
  if (element === video && !video.muted) {
    video.muted = true;
    void video.play().catch(() => {});
  }
};
const start = (element: HTMLMediaElement) => {
  if (failure) return Promise.resolve();
  const current = generation;
  resumeCompression();
  // The engine's own play carries over when another decoder has to take the source.
  const playing =
    element === video && !mediaStream ? Effect.runPromise(engine.player.play()) : element.play();
  return playing.catch((error: unknown) => {
    const refused =
      error instanceof DOMException ? error.name : (error as AudioPlaybackError | null)?.code;
    if (generation === current && !failure && refused === "NotAllowedError" && playbackId)
      askForTap(element);
  });
};

const follow = (resync = true) => {
  if (!split()) return;
  const position = video.currentTime - audioDelay;
  if (position < 0 || position >= audio.duration) {
    // Delay can leave a silent beginning or ending. Playing an ended element restarts it.
    audio.pause();
    const boundary = position < 0 ? 0 : audio.duration;
    if (audio.currentTime !== boundary) audio.currentTime = boundary;
    audioStalled = false;
    const resume = heldForAudio;
    heldForAudio = false;
    if (resume) void start(video);
    return;
  }
  if (audioStalled) {
    if (!heldForAudio) audio.pause();
    return;
  }
  // Small drift is corrected by playing the audio 5% faster or slower, large drift by seeking.
  // A positive audio delay plays the sound later.
  const drift = position - audio.currentTime;
  if (Math.abs(drift) > (resync ? 0.1 : 0.5)) audio.currentTime = position;
  audio.playbackRate =
    video.playbackRate * (Math.abs(drift) > 0.03 ? 1 + Math.sign(drift) * 0.05 : 1);
  if (video.paused || !ready || waiting()) audio.pause();
  else if (audio.paused && !blocked) void start(audio);
};
const fail = (message: string) => {
  if (!playbackId) return;
  failure = message;
  stalled = false;
  audioStalled = false;
  heldForAudio = false;
  // A terminal decoder error can leave playable media buffered underneath its error overlay.
  pauseVideo();
  audio.pause();
  send();
};
// Every window shows the error, so it names this Device.
const unsupported = () =>
  fail(`${localDeviceName() ?? "This device"} can't play this format. Play it on another device.`);
const unavailable = "This media couldn't load. The source may be unavailable or unsupported.";
// Why the engine gave up, whichever decoder it used.
const sourceFailed = ({ code, reason, status }: AudioPlaybackError) => {
  if (code === "NotAllowedError") askForTap(video);
  else if (status) fail(`The media server refused this stream (HTTP ${status}).`);
  else if (video.error)
    // SRC_NOT_SUPPORTED also covers HTTP/DNS failures before any media was read.
    fail(
      video.error.message ||
        (video.error.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
          ? unavailable
          : "This media couldn't play here."),
    );
  else if (reason === "unsupported") unsupported();
  else if (reason === "network") fail(unavailable);
  else fail(`The stream failed (${code?.replace(/^HLS_/, "") ?? "unknown"}).`);
};
const openEngine = () => {
  const scope = Scope.makeUnsafe();
  const player = Effect.runSync(
    createMediaEngine({
      element: video,
      loadMpegts: () => import("mpegts.js"),
      minPlaybackRate: 0.25,
      maxPlaybackRate: 4,
      // Core decides whether and when to try again.
      mediaReadyTimeoutMs: 0,
      stallWatchdogMs: 0,
      stallRecovery: { maxAttempts: 0 },
      onChange: () => {
        updateMapping();
        send();
      },
      onStreamError: (_position, error) => sourceFailed(error),
      subtitleIdentity: (path) => subtitleSource(path) ?? undefined,
    }).pipe(Scope.provide(scope)),
  );
  return {
    player,
    close: () => {
      player.dispose();
      Effect.runFork(Scope.close(scope, Exit.void));
    },
  };
};
const sourceTime = () => engine.player.getSnapshot().sourceTime;
// Pass-through says whether a source is HLS; without it, the path does.
const isPlaylist = (command: NonNullable<typeof loading>) =>
  !!command.hls || isHlsUrl(command.source);
// A capture's element has no programme time to show.
setLocalMedia(() => (playbackId && !mediaStream ? { playbackId, media: video } : null));
// The timeline's loaded segment, only for media that seeks: not a capture, raw MPEG-TS or a live stream.
const buffered = () => {
  let end =
    playbackId && Number.isFinite(video.duration) && !loading?.mpegts && !mediaStream
      ? bufferedEnd(video.buffered, video.currentTime)
      : null;
  if (end !== null && split()) {
    const sound = bufferedEnd(audio.buffered, Math.max(0, video.currentTime - audioDelay));
    end = sound === null ? null : Math.min(end, sound + audioDelay);
  }
  setBuffered(end === null ? null : { playbackId: playbackId!, end });
};
let mediaEvents = new AbortController();
const observeElements = () => {
  const on = (element: EventTarget, event: string, listener: () => void) =>
    element.addEventListener(event, listener, { signal: mediaEvents.signal });
  for (const event of [
    "loadedmetadata",
    "durationchange",
    "pause",
    "playing",
    "waiting",
    "seeked",
    "ended",
    "ratechange",
    "resize",
  ]) {
    on(video, event, () => {
      // Following the clock nudges the rate many times a second; Core doesn't need to hear each one.
      if (event === "ratechange" && following) return;
      if (event === "waiting" || event === "playing") stalled = event === "waiting";
      if (event === "pause" || event === "ended") suspendCompression();
      else if (event === "playing") resumeCompression();
      // A graph WebKit held back until the duration was known may start now.
      if ((event === "loadedmetadata" || event === "durationchange") && !processing && loading)
        prepareProcessing(loading);
      if (event !== "durationchange" && event !== "resize") follow(event !== "ratechange");
      send(event === "seeked");
    });
  }
  on(video, "canplay", () => {
    ready = true;
    send();
  });
  for (const event of ["progress", "timeupdate", "seeking", "seeked", "emptied"]) {
    on(video, event, buffered);
    on(audio, event, buffered);
  }
  on(video, "timeupdate", () => {
    follow(false);
    if (performance.now() - reportedAt > 1000) send(true);
  });
  // A capture plays outside the engine.
  on(video, "error", () => {
    if (mediaStream) fail(video.error?.message || "This media couldn't play here.");
  });
  on(audio, "error", () => fail(audio.error?.message || "This media couldn't play here."));
  on(audio, "waiting", () => {
    const position = video.currentTime - audioDelay;
    if (!split() || following || audio.ended || position < 0 || position >= audio.duration) return;
    audioStalled = true;
    // Sound must keep decoding to become ready again; hold the picture instead of chasing it with seeks.
    heldForAudio ||= !video.paused;
    pauseVideo();
    if (!heldForAudio) audio.pause();
    send();
  });
  on(audio, "canplay", () => {
    if (!split() || !audioStalled || audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return;
    audioStalled = false;
    const resume = heldForAudio;
    heldForAudio = false;
    if (resume) void start(video);
    send();
  });
};
observeElements();
let engine = openEngine();

// iOS ignores a media element's volume (it always reads 1), so there 0 mutes it.
const fixedVolume = (() => {
  video.volume = 0.5;
  const fixed = video.volume !== 0.5;
  video.volume = 1;
  return fixed;
})();
const apply = () => {
  const silent = fixedVolume && volume === 0;
  video.muted = split() || blocked || !!following || loading?.output?.sound === false || silent;
  audio.muted = blocked || !!following || loading?.output?.sound === false || silent;
  video.volume = audio.volume = processing ? 1 : volume;
  processing?.level.gain.setTargetAtTime(outputLevel(), processing.context.currentTime, 0.01);
};
const outputLevel = () => (blocked || following ? 0 : volume);
// Creating a graph is opt-in; disabled playback retains the ordinary decoder/output path.
const resumeCompression = () => {
  const current = processing;
  if (!current || following || current.context.state === "running") return;
  void current.context.resume().then(
    () => {
      if (processing !== current) return;
      setBlocked(false);
      apply();
      follow();
    },
    () => {
      if (processing === current) setBlocked(true);
    },
  );
  setTimeout(() => {
    if (
      processing === current &&
      current.context.state === "suspended" &&
      !following &&
      !video.paused
    )
      setBlocked(true);
  }, 500);
};
const suspendCompression = () => {
  const current = processing;
  if (!current) return;
  void current.context.suspend().then(
    () => {
      // Resume can arrive before suspension finishes.
      if (processing === current && !following && !video.paused && !video.ended)
        resumeCompression();
    },
    () => {},
  );
};
/** Whether the player's element plays through Web Audio (the compressor's and FX's graph, kept until the item unloads). */
export const throughWebAudio = () => !!processing;
/** This Device would compress the sound it plays, but WebKit's element source would make HLS and live streams silent. */
export const cantCompressHere = (playback: string) =>
  playback === playbackId &&
  !!loading &&
  !following &&
  !mediaStream &&
  !loading.liveSourceId &&
  loading.output?.sound !== false &&
  !canRouteThroughWebAudio({
    live: live() || !!loading.mpegts,
    protocol: isPlaylist(loading) ? "hls" : undefined,
  });
/** This Device plays the item, but its page isn't isolated enough for openDAW. */
export const cantRunFxHere = (playback: string) =>
  playback === playbackId && !!loading && !isOpenDawSupported();
// Until metadata arrives a pasted stream may turn out live (duration Infinity), which WebKit can't compress.
const durationUnknownHere = () =>
  Number.isNaN(video.duration) && !canRouteThroughWebAudio({ live: true });
// openDAW loads and runs only while FX is on; the sound plays without it otherwise.
const openFx = (context: AudioContext) => {
  const scope = Scope.makeUnsafe();
  const insert = Effect.runSync(
    createOpenDawInsert(context, {
      onStatusChange: (status) => {
        if (status.state !== "failed") return;
        console.warn("FX stopped", status.error);
        const problem =
          status.error._tag === "AudioUnsupportedError"
            ? "This browser can't run FX here, so this item plays without it."
            : "FX couldn't run in this browser, so this item plays without it.";
        for (const listener of fxProblemListeners) listener(problem);
      },
    }).pipe(Scope.provide(scope)),
  );
  return { insert, scope };
};
// The compressor and FX share one graph: element → compressor → FX insert → volume → speakers.
const prepareProcessing = ({
  compressor,
  fx,
}: {
  compressor?: CompressorSettings;
  fx?: FxSettings;
}) => {
  if (mediaStream || loading?.liveSourceId || following || loading?.output?.sound === false) return;
  if (!compressor) return;
  if (
    !processing &&
    (compressor.enabled || fxActive(fx)) &&
    playbackId &&
    !cantCompressHere(playbackId) &&
    !durationUnknownHere()
  ) {
    let context: AudioContext | undefined;
    try {
      // The default, asked for: on Android, relaxed sound makes contexts that ask for none "playback"
      // (sendspin.ts), whose longer buffers would put this sound behind the picture.
      context = new AudioContext({ latencyHint: "interactive" });
      const graph = createCompressor(context, compressor);
      const source = context.createMediaElementSource(split() ? audio : video);
      source.connect(graph.input);
      const level = context.createGain();
      level.gain.value = outputLevel();
      level.connect(context.destination);
      const effects = openFx(context);
      graph.output.connect(effects.insert.input);
      effects.insert.output.connect(level);
      processing = { context, graph, fx: effects, level, source };
    } catch {
      void context?.close().catch(() => {});
      fail("This browser couldn't start the compressor or FX. Turn them off and try again.");
      return;
    }
  }
  processing?.graph.set(compressor);
  if (fx) processing?.fx.insert.set(fx);
  if (!video.paused) resumeCompression();
  else if (ready || loading?.paused) suspendCompression();
};
// Source timestamps need a real mapping. Native HLS and MPEG-TS do not expose one;
// an offset guessed from when the receiver joined would misrepresent synchronization.
const clock = () => {
  const sample = !failure && following && soundClock(following.group);
  if (!sample || !following) return null;
  if (!canMapClock()) return { speed: sample.speed };
  if (!sourcePts()) return sample;
  if (sourceTime() !== "ready") return null;
  const position = engine.player.mediaTimeOf(sample.position);
  return position === undefined ? { speed: sample.speed } : { ...sample, position };
};
const setFollow = (follow: Follow | null) => {
  followGeneration++;
  unfollow?.();
  unfollow = null;
  following = follow;
  if (follow) suspendCompression();
  else if (loading) prepareProcessing(loading);
  apply();
  if (!follow) {
    video.playbackRate = video.defaultPlaybackRate;
    return;
  }
  const current = generation,
    revision = ++followGeneration;
  void import("./picture-clock").then(({ followClock }) => {
    if (following === follow && generation === current && revision === followGeneration)
      unfollow = followClock(
        video,
        clock,
        () => {
          void start(video);
        },
        (waiting) => reportBehind({ picture: waiting }),
      );
  });
};
// Only hls.js tells where the source's timestamps start; engines without MSE keep native HLS.
const mapsTimestamps = (command: NonNullable<typeof loading>) =>
  (command.follow?.timeline?.kind === "source-pts" || !!command.follow?.pts) &&
  !command.mpegts &&
  ("MediaSource" in window || "ManagedMediaSource" in window);
const sourcePts = () =>
  (following?.timeline?.kind ?? (following?.pts ? "source-pts" : "position")) === "source-pts";
// Pending hls.js support is distinct from an actually selected native fallback.
const canMapClock = () =>
  !following ||
  (following.timeline?.mapping !== "unavailable" &&
    !loading?.mpegts &&
    (!sourcePts() || sourceTime() !== "unavailable"));
const updateMapping = () =>
  setPictureMapping(playbackId && following ? { playbackId, unavailable: !canMapClock() } : null);
// An HLS EVENT playlist starts at its first segment; hls.js would start it at the live edge.
const begin = (command: NonNullable<typeof loading>) =>
  command.startPosition ?? (command.eventStart ? 0 : undefined);
// Couch relays its own HLS, so hls.js can read it and gives every browser the same live timeline; another
// site's may refuse the page, and only the browser's own HLS plays without CORS. Each is the other's fallback.
const open = (command: NonNullable<typeof loading>) => {
  const current = generation;
  const timestamps = mapsTimestamps(command);
  const hosted = new URL(command.source, location.href).origin === location.origin;
  const hls = timestamps || isPlaylist(command);
  Effect.runFork(
    engine.player
      .load(
        { url: command.source, protocol: command.mpegts ? "mpegts" : hls ? "hls" : "progressive" },
        {
          startPositionSeconds: begin(command),
          preferNativeHls: !timestamps && !hosted,
          // Core caps a master at the chosen quality: start there, and step down when the link can't carry it.
          startQuality: "highest",
          audioTrack: command.audioTrack ?? command.preferences?.audioLanguage,
          subtitleTrack: preferredSubtitle(command),
          subtitles: command.subtitles?.map(subtitleFile),
          subtitleDelaySeconds: subtitleDelay,
          // hls.js's own live and buffer limits: kit's are for radio.
          hlsConfig: {
            liveSyncDurationCount: 3,
            liveMaxLatencyDurationCount: Infinity,
            lowLatencyMode: true,
            maxBufferLength: 30,
            maxMaxBufferLength: 600,
            enableCEA708Captions: !command.subtitles?.length,
          },
          mpegtsConfig: { enableStashBuffer: false, liveBufferLatencyChasing: !following },
        },
      )
      .pipe(
        Effect.match({
          onFailure: (error) => {
            if (generation === current && error.code !== "MEDIA_LOAD_SUPERSEDED")
              sourceFailed(error);
          },
          onSuccess: () => {
            if (generation === current && !command.paused && !following) void start(video);
          },
        }),
      ),
  );
};
const subtitleFile = ({ source, title, language }: ExternalSubtitle) => ({
  url: source,
  label: title,
  language,
});
const reset = () => {
  generation++;
  playbackId = null;
  loading = null;
  mediaStream = null;
  setFollow(null);
  engine.close();
  ready = false;
  stalled = false;
  audioStalled = false;
  heldForAudio = false;
  failure = null;
  subtitleDelay = 0;
  audioDelay = 0;
  setBuffered(null);
  setPictureMapping(null);
  setBlocked(false);
  if (processing) mediaEvents.abort();
  for (const element of [video, audio]) {
    element.pause();
    element.srcObject = null;
    element.removeAttribute("src");
    element.crossOrigin = null;
    element.load();
  }
  if (processing) {
    processing.source.disconnect();
    processing.fx.insert.dispose();
    Effect.runFork(Scope.close(processing.fx.scope, Exit.void));
    processing.graph.dispose();
    processing.level.disconnect();
    void processing.context.close().catch(() => {});
    processing = null;
    // A media-element source cannot be detached back to native output. Replace the elements so
    // the next Direct load, especially WebRTC, has no Web Audio graph or CORS requirement.
    const nextVideo = createVideo(),
      nextAudio = document.createElement("audio");
    video.replaceWith(nextVideo);
    audio.replaceWith(nextAudio);
    video = nextVideo;
    audio = nextAudio;
    mediaEvents = new AbortController();
    observeElements();
  }
  engine = openEngine();
  apply();
};

// Direct capture uses the same element, controls and PlayerState as URL playback.
// The session owns the tracks; replacing this renderer must not stop its capture.
export function attachStream(
  command: Extract<PlaybackCommand, { type: "load" }>,
  stream: MediaStream,
) {
  reset();
  playbackId = command.playbackId;
  loading = { ...command, output: command.output ?? command.liveOutput };
  mediaStream = stream;
  volume = (command.liveOutput?.volume ?? volume * 100) / 100;
  engine.player.setPlaybackRate(1);
  video.srcObject = stream;
  for (const subtitle of command.subtitles ?? []) engine.player.addSubtitle(subtitleFile(subtitle));
  const wanted = preferredSubtitle(command);
  selectSubtitle(typeof wanted === "string" ? findTrackByLanguage(subtitles(), wanted) : wanted);
  subtitleDelay = command.subtitleDelay ?? 0;
  engine.player.setSubtitleDelay(subtitleDelay);
  apply();
  if (!command.paused) void start(video);
  send();
}

export function streamChanged(id: string, stream: MediaStream, error?: string) {
  if (playbackId !== id || mediaStream !== stream) return;
  if (error) {
    fail(error);
    return;
  }
  // Chromium never plays tracks added to a stream it was given empty: bind it again with them.
  const playing = !video.paused;
  video.srcObject = stream;
  if (playing) void start(video);
  send();
}

const subtitles = () =>
  engine.player.getSnapshot().tracks.filter((track) => track.kind === "subtitle");
// Core sends -1 to turn subtitles off.
const selectSubtitle = (index = -1) =>
  engine.player.selectTrack("subtitle", index < 0 ? undefined : index);

export function play(command: PlaybackCommand) {
  if ("playbackId" in command && command.type !== "load" && command.playbackId !== playbackId)
    return;
  switch (command.type) {
    case "load":
      reset();
      playbackId = command.playbackId;
      if (command.output && !command.output.picture && !command.output.sound) break;
      // The primary element can render audio. Selecting the separate rendition here
      // avoids even opening the video's URL for sound-only playback.
      command = {
        ...command,
        ...(command.output?.picture === false && command.output.sound && command.audioSource
          ? {
              source: command.audioSource,
              audioSource: undefined,
              hls: isHlsUrl(command.audioSource),
              mpegts: false,
            }
          : {}),
        ...(command.follow || command.output?.sound === false ? { audioSource: undefined } : {}),
      };
      loading = command;
      subtitleDelay = command.subtitleDelay ?? 0;
      audioDelay = command.preferences?.audioDelay ?? 0;
      engine.player.setPlaybackRate(command.preferences?.speed ?? 1);
      if (command.follow) setFollow(command.follow);
      apply();
      for (const [element, source] of [
        [video, command.source],
        [audio, command.audioSource],
      ] as const) {
        if (!source) continue;
        // The app allows googlevideo in CORS mode (app/main.ts); browsers fetch it without CORS.
        element.crossOrigin =
          ((command.compressor?.enabled || fxActive(command.fx)) && !command.liveSourceId) ||
          (window.couchApp && new URL(source).hostname.endsWith(".googlevideo.com"))
            ? "anonymous"
            : null;
        if (element === audio) element.src = source;
      }
      if (!command.follow && !command.liveSourceId) prepareProcessing(command);
      apply();
      updateMapping();
      open(command);
      break;
    case "follow":
      if (loading && command.compressor) loading.compressor = command.compressor;
      if (loading && command.fx) loading.fx = command.fx;
      setFollow(command.follow);
      // Scheduled audio owns all sound while this element follows picture.
      if (command.follow) {
        audioStalled = false;
        heldForAudio = false;
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
      }
      // A live clock needs hls.js's timestamps; a picture playing natively switches to it.
      if (
        loading &&
        sourceTime() === "unavailable" &&
        mapsTimestamps({ ...loading, follow: command.follow ?? undefined })
      ) {
        audio.removeAttribute("src");
        audio.load();
        ready = false;
        open({ ...loading, follow: command.follow ?? undefined });
      }
      updateMapping();
      break;
    case "compressor":
      if (!mediaStream && loading && !loading.liveSourceId) {
        loading.compressor = command.settings;
        prepareProcessing(loading);
        apply();
      }
      break;
    case "fx":
      if (!mediaStream && loading && !loading.liveSourceId) {
        loading.fx = command.settings;
        prepareProcessing(loading);
        apply();
      }
      break;
    case "addSubtitle":
      selectSubtitle(engine.player.addSubtitle(subtitleFile(command)));
      break;
    case "pause":
      // A paused live stream resumes where it is now, not where it was paused: it loads again at its live edge. A
      // picture following synced sound keeps that sound's clock instead; one already playing carries on.
      if (!command.paused && loading?.paused && !failure && !following && !mediaStream && live()) {
        play({ ...loading, paused: false, startPosition: undefined, eventStart: undefined });
        break;
      }
      if (loading) loading.paused = command.paused;
      heldForAudio = !command.paused && audioStalled;
      if (command.paused || heldForAudio) {
        pauseVideo();
        if (command.paused) audio.pause();
        else void start(audio);
      } else void start(video);
      break;
    case "audioPause":
      if (loading) loading.paused = true;
      heldForAudio = false;
      pauseVideo();
      audio.pause();
      break;
    case "seek":
      if (!mediaStream) {
        engine.player.seek(command.position);
        if (split()) audio.currentTime = Math.max(0, command.position - audioDelay);
      }
      break;
    case "speed":
      if (!mediaStream) engine.player.setPlaybackRate(command.speed);
      break;
    case "volume":
      volume = command.volume / 100;
      apply();
      break;
    case "track":
      if (command.kind === "audio") engine.player.selectTrack("audio", command.index);
      if (command.kind === "subtitle") selectSubtitle(command.index);
      // A live stream that loads again at its live edge (pause) keeps the tracks chosen here.
      if (loading)
        loading[command.kind === "audio" ? "audioTrack" : "subtitleTrack"] = command.index;
      break;
    case "audioDelay":
      audioDelay = command.delay;
      if (split() && audioStalled) audio.currentTime = Math.max(0, video.currentTime - audioDelay);
      follow();
      buffered();
      break;
    case "subtitleDelay":
      subtitleDelay = command.delay;
      if (loading) loading.subtitleDelay = command.delay;
      engine.player.setSubtitleDelay(command.delay);
      break;
    case "stop":
      reset();
      break;
  }
  send(command.type === "seek");
}

// Reports go to Core while connected. Core listens only to the tab it chose to play.
export function connectRenderer(listener: (state: PlayerState) => void) {
  if (!holder.isConnected) document.body.append(holder);
  report = listener;
  reported = "";
  send();
  return () => {
    report = undefined;
    reset();
  };
}

// Shows the picture inside `parent` (a React 19 ref callback). Moving the element within
// one task keeps it playing.
export function renderInto(parent: HTMLElement | null) {
  if (!parent) return;
  parent.append(video);
  return () => {
    holder.append(video);
  };
}

// "Tap to hear" (#644): whether this browser is waiting for a gesture before it plays sound.
export function onBlocked(listener: (blocked: boolean) => void) {
  blockedListeners.add(listener);
  listener(blocked || !!unlockSound);
  return () => {
    blockedListeners.delete(listener);
  };
}
// FX couldn't run in this browser; the sound plays on without it.
export function onFxProblem(listener: (problem: string) => void) {
  fxProblemListeners.add(listener);
  return () => {
    fxProblemListeners.delete(listener);
  };
}
export function hear() {
  resumeCompression();
  unlockSound?.();
  unlockSound = null;
  setBlocked(false);
  notify();
  apply();
  void start(video);
  if (split()) void start(audio);
}

// iOS lets a media element play by itself only after a gesture has touched it once.
const unlock = () => {
  for (const element of [video, audio])
    if (!element.hasAttribute("src") && !element.srcObject) element.load();
};
addEventListener("pointerdown", unlock, { capture: true, once: true });

// The Couch app is usually a screen. Its first HLS start would otherwise wait for hls.js to load and evaluate.
// A failed preload stays quiet: that first start imports it again and reports the error.
if (window.couchApp) requestIdleCallback(() => void import("hls.js").catch(() => {}));
