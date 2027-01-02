import type { AudioQueueError } from "@avoid.quest/media";
import * as Queue from "@avoid.quest/media/queue";
import { positionAt } from "@avoid.quest/media/sync";
import { Result } from "effect";
import { SecureRandom } from "effect/crypto";

import { ALREADY_QUEUED } from "../shared/play-on";
import { playbackDefault } from "../shared/playback-default";
import type {
  Action,
  AudioSelection,
  Domain,
  PlaybackActor,
  ExternalSubtitle,
  PlaybackCommand,
  PlaybackClock,
  PlayerState,
  QueueEntry,
  RadioProgramme,
  SessionState,
} from "../shared/protocol";
import type { SoundRouteState } from "../shared/sound";
import { TOO_LATE, undoMs } from "../shared/undo";
import { supportsCurrentVideoQuality } from "../shared/video-quality";
import type { HistorySelection, WatchingProfile } from "../shared/viewing";
import type { PlaybackContinuation } from "./continuation";
import { UnavailableError } from "./media-errors";
import { QUEUE_FULL, STORAGE_ERROR, PLAY_CANCELED } from "./messages";
import { createProgress, playbackMediaId, ViewingError } from "./progress";
import { createRadioRetry } from "./radio-retry";
import { isEpisode } from "./series";
import type { Store } from "./store";
import type { WebMediaSource } from "./web-media";

type Metadata = Pick<
  QueueEntry,
  | "thumbnail"
  | "images"
  | "duration"
  | "endless"
  | "kind"
  | "subtitle"
  | "description"
  | "collection"
  | "creator"
> & { title?: string };
export type MediaSource = {
  preview?: WebMediaSource["preview"];
  audioManifest?: { url: string; text: string };
  credentialOrigin?: string;
  liveSourceId?: string;
  publicNetwork?: boolean;
  audioOnly?: boolean;
  hasAudio?: boolean;
  mpegts?: boolean;
  mpv?: boolean;
  hls?: boolean;
  hlsSelection?: WebMediaSource["hlsSelection"];
  hlsMaxHeight?: number;
  videoQualities?: WebMediaSource["videoQualities"];
  source: string;
  mimeType?: string;
  audioSource?: string;
  startPosition?: number;
  subtitles?: ExternalSubtitle[];
  subtitleWarning?: string;
  chapters?: WebMediaSource["chapters"];
  metadata?: Metadata;
  radio?: boolean;
  eventStart?: boolean;
  expiry?: WebMediaSource["expiry"];
  renewal?: WebMediaSource["renewal"];
};
type SessionOptions = {
  resolveSource?: (
    entry: QueueEntry,
    playbackId: string,
    signal: AbortSignal
  ) => MediaSource | Promise<MediaSource>;
  prepareRecoveredSource?: (
    media: WebMediaSource,
    playbackId: string,
    signal: AbortSignal
  ) => Promise<MediaSource>;
  observe?: (player: PlayerState) => void;
  stopped?: (pendingPlaybackId: string | null) => void;
  invalidate?: (...domains: Domain[]) => void;
  comesNext?: (entry: QueueEntry) => void;
  takeNext?: (
    entry: QueueEntry
  ) => { playbackId: string; media: MediaSource } | undefined;
  moved?: (from: string | null, to: string) => void;
  entered?: () => void;
  now?: () => number;
  systemAudio?: boolean;
  prepareAudio?: (entry?: QueueEntry) => string;
  resolveContinuation?: (
    entry: QueueEntry,
    signal: AbortSignal
  ) => PlaybackContinuation | null | Promise<PlaybackContinuation | null>;
};

export type PlaybackStore = Store & ReturnType<Store["playback"]>;
const AUTOPLAY_PREVIEW = 10;
const AUTOPLAY_PAGE = 50;
const clockTolerance = 0.25;
const aheadSeconds = 20;
const QUEUE_ERRORS: Record<AudioQueueError["code"], string> = {
  DUPLICATE_ENTRY: ALREADY_QUEUED,
  ENTRY_NOT_FOUND: "It's no longer in Up next.",
  QUEUE_FULL,
  UNDO_MISMATCH: "Up next changed meanwhile. Try again.",
};
const checked = <A>(change: Result.Result<A, AudioQueueError>): A =>
  Result.getOrThrowWith(change, ({ code }) => new Error(QUEUE_ERRORS[code]));
const isQueueAction = (
  action: Action
): action is Extract<
  Action,
  {
    type:
      | "enqueue"
      | "remove"
      | "clearUpNext"
      | "restoreRemoved"
      | "unqueue"
      | "move"
      | "play";
  }
> =>
  action.type === "enqueue" ||
  action.type === "remove" ||
  action.type === "clearUpNext" ||
  action.type === "restoreRemoved" ||
  action.type === "unqueue" ||
  action.type === "move" ||
  action.type === "play";
const isSettingsAction = (
  action: Action
): action is Extract<
  Action,
  { type: "preferences" | "savePlaybackDefault" | "audioDelay" }
> =>
  action.type === "preferences" ||
  action.type === "savePlaybackDefault" ||
  action.type === "audioDelay";
const isTransportAction = (
  action: Action
): action is Extract<
  Action,
  {
    type:
      | "pause"
      | "speed"
      | "subtitleDelay"
      | "track"
      | "seek"
      | "mute"
      | "next"
      | "stop"
      | "undoStop";
  }
> =>
  action.type === "pause" ||
  action.type === "speed" ||
  action.type === "subtitleDelay" ||
  action.type === "track" ||
  action.type === "seek" ||
  action.type === "mute" ||
  action.type === "next" ||
  action.type === "stop" ||
  action.type === "undoStop";
const isRadio = (entry: QueueEntry | undefined) =>
  entry?.kind === "radio" || entry?.source.startsWith("radio:") === true;
const listEnd = (list: PlaybackContinuation | null, current: string | null) =>
  list ? (list.entries.at(-1)?.id ?? current) : undefined;
const onWire = (
  command: Extract<PlaybackCommand, { type: "load" }> &
    Partial<
      Pick<
        MediaSource,
        | "preview"
        | "audioManifest"
        | "credentialOrigin"
        | "publicNetwork"
        | "hasAudio"
        | "renewal"
        | "audioOnly"
        | "metadata"
        | "subtitleWarning"
        | "expiry"
        | "videoQualities"
        | "chapters"
      >
    > & {
      headers?: Record<string, string>;
      audioSelection?: AudioSelection;
    }
) => {
  const {
    preview: _preview,
    headers: _headers,
    audioManifest: _audioManifest,
    audioSelection: _audioSelection,
    credentialOrigin: _credentialOrigin,
    publicNetwork: _publicNetwork,
    hasAudio: _hasAudio,
    renewal: _renewal,
    audioOnly: _audioOnly,
    metadata: _metadata,
    subtitleWarning: _subtitleWarning,
    expiry: _expiry,
    videoQualities: _videoQualities,
    chapters: _chapters,
    mimeType,
    ...wire
  } = command;
  return { wire, mimeType };
};
const stripRecovered = (
  fresh: (MediaSource | WebMediaSource) & { headers?: Record<string, string> }
) => {
  const {
    metadata: _metadata,
    expiry: _expiry,
    renewal: _renewal,
    headers: _headers,
    publicNetwork: _publicNetwork,
    videoQualities: _videoQualities,
    ...media
  } = fresh;
  return media;
};
export function createSession(
  store: PlaybackStore,
  sendPlayer: (command: PlaybackCommand) => void,
  publish: (state: SessionState, clock?: PlaybackClock) => void,
  options: SessionOptions = {}
) {
  const removedEntries = new Map<
    string,
    { removed: Queue.Removed<QueueEntry>; timer: ReturnType<typeof setTimeout> }
  >();
  let audioInterrupted = false;
  let resolution: AbortController | null = null;
  let qualityResolution: AbortController | null = null;
  let audioOnly = false;
  let audioSelection: AudioSelection | undefined;
  let pendingAudioSelection = false;
  let subtitleWarning: string | null = null;
  let playIntent = 0;
  let activePlayIntent = 0;
  let reservation = 0;
  let expiry: MediaSource["expiry"];
  let addedSubtitles: ExternalSubtitle[] = [];
  let webRecovery: { paused: boolean } | null = null;
  let pendingPause: boolean | null = null;
  let loadsPaused = false;
  let pauses = 0;
  let pendingSeek: {
    playbackId: string;
    position: number;
    from: number;
  } | null = null;
  let stopped:
    | {
        entryId: string;
        player: PlayerState;
        timer: ReturnType<typeof setTimeout>;
        changed?: true;
      }
    | undefined;
  const forgetStop = () => {
    clearTimeout(stopped?.timer);
    stopped = undefined;
  };
  let webRetried = false;
  let failedPlaybackId: string | null = null;
  let quiescing = false;
  let continuation = store.playbackContinuation();
  let continuationResolution: AbortController | null = null;
  let listPart: AbortController | null = null;
  let continuationManualSources: string[] = [];
  let awaitingContinuation:
    | "ended"
    | { authorize: () => void; playedBy?: PlaybackActor }
    | false = false;
  const admitted = () => !quiescing;
  const assertAdmitted = () => {
    if (!admitted()) throw new ViewingError("Couch is closing.", 503);
  };
  const radioRetry = createRadioRetry(options.now);
  const activeProfile = store.activeProfile();
  const savedPlace = store.queueCursorEntryId();
  const savedEntries = [
    ...new Map(store.queue.map((entry) => [entry.id, entry])).values(),
  ];
  let queue: Queue.Queue<QueueEntry> = {
    ...Queue.emptyQueue,
    entries: savedEntries,
    currentIndex: savedEntries.findIndex((entry) => entry.id === savedPlace),
  };
  const state: SessionState & Required<Pick<SessionState, "preferences">> = {
    queue: queue.entries,
    currentEntryId: null,
    presentationId: null,
    queueCursorEntryId: Queue.current(queue)?.id ?? null,
    activeProfile,
    preferences: store.playbackPreferences(activeProfile.id),
    autoplay: {
      enabled:
        store.playbackPreferences(activeProfile.id).profile.autoplay !== false,
      contextTitle: continuation?.title ?? null,
      upcoming: continuation?.entries.slice(0, AUTOPLAY_PREVIEW) ?? [],
      total: continuation?.entries.length ?? 0,
    },
    player: {
      playbackId: null,
      status: "idle",
      position: 0,
      duration: null,
      volume: 100,
      seekable: false,
      error: null,
    },
  };
  let published: Omit<SessionState, "player"> | undefined;
  let publishedPlayer: string | undefined;
  let publishedClock: PlaybackClock | undefined;
  let reported = { position: Number.NaN, at: 0 };
  const publishState = (observation = false, suppressClock = false) => {
    const { player, ...rest } = state;
    const { position, duration, volume: _volume, ...details } = player;
    const playerDetails = JSON.stringify(details);
    const previousPublished = published;
    const clockOnly =
      observation &&
      !!previousPublished &&
      playerDetails === publishedPlayer &&
      Object.keys({ ...previousPublished, ...rest }).every(
        (key) => Reflect.get(previousPublished, key) === Reflect.get(rest, key)
      );
    const at = (options.now ?? Date.now)(),
      rate =
        player.status === "playing" && !player.buffering
          ? (player.speed ?? 1)
          : 0;
    const clock = {
      playbackId: player.playbackId,
      position,
      duration,
      at,
      rate,
    };
    if (position !== reported.position) reported = { position, at };
    const holds =
      !!publishedClock &&
      publishedClock.playbackId === player.playbackId &&
      rate === publishedClock.rate &&
      duration === publishedClock.duration &&
      Math.abs(
        position -
          publishedClock.position -
          ((Math.max(reported.at, publishedClock.at) - publishedClock.at) /
            1000) *
            rate
      ) < clockTolerance;
    if (clockOnly && (suppressClock || holds)) return;
    published = rest;
    publishedPlayer = playerDetails;
    if (!holds) publishedClock = clock;
    publish(state, clockOnly ? clock : undefined);
  };
  const positionNow = () => {
    const { buffering, duration, position, speed = 1, status } = state.player;
    if (status !== "playing" || buffering || !publishedClock) return position;
    const at = Math.max(reported.at, publishedClock.at),
      now = (options.now ?? Date.now)();
    if (now - at > 3000) return position;
    return positionAt({ position, at, rate: speed, duration }, now);
  };
  const syncAutoplayState = () => {
    const enabled = state.preferences?.profile.autoplay !== false;
    const upcoming = continuation?.entries.slice(0, AUTOPLAY_PREVIEW) ?? [];
    const pending = continuationResolution !== null;
    const contextTitle = continuation?.title ?? null;
    const total = continuation?.entries.length ?? 0;
    const changed =
      state.autoplay?.enabled !== enabled ||
      state.autoplay.upcoming.map((entry) => entry.id).join() !==
        upcoming.map((entry) => entry.id).join() ||
      state.autoplay.contextTitle !== contextTitle ||
      state.autoplay.total !== total ||
      (state.autoplay.pending === true) !== pending;
    if (!changed) return;
    state.autoplay = {
      enabled,
      contextTitle,
      upcoming,
      total,
      ...(pending ? { pending: true } : {}),
    };
  };
  const broadcast = (observation = false, suppressClock = false) => {
    syncAutoplayState();
    if (
      state.radioProgramme &&
      (state.radioProgramme.playbackId !== state.player.playbackId ||
        !["playing", "paused"].includes(state.player.status))
    )
      state.radioProgramme = null;
    publishState(observation, suppressClock);
  };
  const cancelRadioRetry = (isSameStation = false) => {
    radioRetry.cancel(isSameStation);
    state.radioRetry = null;
  };
  const invalidate = (...domains: Domain[]) => {
    if (admitted()) options.invalidate?.(...domains);
  };
  let listEntryId: string | undefined;
  const progress = createProgress(
    store,
    () => {
      state.progressError = null;
      invalidate("progress");
    },
    options.now,
    (finished) =>
      isEpisode(finished) && finished.id === listEntryId
        ? continuation?.entries[0]
        : undefined
  );
  const persistProgress = (save: () => void, required = false) => {
    try {
      save();
    } catch {
      state.progressError = STORAGE_ERROR("your progress");
      if (required) {
        broadcast();
        throw new Error(state.progressError);
      }
    }
  };
  const finishProgress = (nearEnd = false, required = false) =>
    persistProgress(() => progress.finish(nearEnd), required);
  const show = (next: Queue.Queue<QueueEntry>) => {
    queue = next;
    state.queue = next.entries;
    state.queueCursorEntryId = Queue.current(next)?.id ?? null;
  };
  const saveQueue = (next: Queue.Queue<QueueEntry>, cancelRecovery = true) => {
    if (next === queue) return;
    store.saveQueue(next.entries, Queue.current(next)?.id);
    if (
      stopped &&
      (next.entries.length !== queue.entries.length ||
        next.entries.some((entry, i) => entry.id !== queue.entries[i]?.id))
    )
      stopped.changed = true;
    show(next);
    state.queueRemoval = undefined;
    state.queueError = null;
    if (cancelRecovery) cancelWebRecovery();
  };
  const offerUndo = (entryId: string, removed: Queue.Removed<QueueEntry>) => {
    const token = SecureRandom.uuidV4Unsafe();
    const timer = setTimeout(() => {
      removedEntries.delete(token);
      if (state.queueRemoval?.token === token) state.queueRemoval = undefined;
      broadcast();
    }, undoMs);
    timer.unref?.();
    removedEntries.set(token, { removed, timer });
    state.queueRemoval = { entryId, token };
  };
  const saveQueueCursor = (
    entryId: string,
    next: Queue.Queue<QueueEntry>,
    context: PlaybackContinuation | null,
    beforeCommit: () => void
  ) => {
    let completingProgress = false;
    try {
      store.saveQueueCursor(entryId, () => {
        if (next.entries !== queue.entries)
          store.saveQueue(next.entries, entryId);
        if (context !== continuation) store.savePlaybackContinuation(context);
        completingProgress = true;
        beforeCommit();
        completingProgress = false;
      });
      state.queueError = null;
    } catch (error) {
      if (completingProgress) throw error;
      state.queueError = STORAGE_ERROR("your place in Up next");
      broadcast();
      throw new Error(state.queueError, { cause: error });
    }
    show(next);
    continuation = context;
  };
  const extendWith = (lastEntryId: string, entries: QueueEntry[]) => {
    if (!continuation) return false;
    if ((continuation.entries.at(-1)?.id ?? lastEntryId) !== lastEntryId)
      return false;
    const extended = {
      ...continuation,
      entries: [...continuation.entries, ...entries],
    };
    try {
      store.savePlaybackContinuation(extended);
    } catch {
      state.queueError = STORAGE_ERROR("Autoplay");
      return false;
    }
    continuation = extended;
    return true;
  };
  const afterManualEntry = (entry: QueueEntry) =>
    continuation?.entries[0]?.source === entry.source
      ? { ...continuation, entries: continuation.entries.slice(1) }
      : continuation;
  const cancelContinuation = (keepPart = false) => {
    if (
      keepPart &&
      continuationResolution &&
      continuationResolution === listPart
    )
      return;
    continuationResolution?.abort();
    continuationResolution = null;
    continuationManualSources = [];
    awaitingContinuation = false;
  };
  const resolveContinuation = (entry: QueueEntry) => {
    const resolver = options.resolveContinuation;
    if (!resolver) return;
    const controller = new AbortController();
    const manualSources: string[] = [];
    continuationManualSources = manualSources;
    continuationResolution = controller;
    broadcast();
    void Promise.resolve()
      .then(() => {
        controller.signal.throwIfAborted();
        return resolver(entry, controller.signal);
      })
      .then((context) => {
        if (
          !admitted() ||
          controller.signal.aborted ||
          continuationResolution !== controller
        )
          return;
        let consumed = 0;
        for (const source of manualSources)
          if (context?.entries[consumed]?.source === source) consumed++;
        const remaining =
          context && consumed
            ? { ...context, entries: context.entries.slice(consumed) }
            : context;
        store.savePlaybackContinuation(remaining);
        continuation = remaining;
        continuationResolution = null;
        const advance = awaitingContinuation;
        awaitingContinuation = false;
        broadcast();
        if (advance === "ended" && state.player.status === "ended")
          advanceNext();
        else if (
          advance &&
          typeof advance === "object" &&
          !["error", "unavailable"].includes(state.player.status)
        ) {
          advance.authorize();
          if (!advanceNext(advance.authorize, advance.playedBy)) stop();
        }
      })
      .catch(() => {
        if (continuationResolution !== controller) return;
        const advance = awaitingContinuation;
        continuationResolution = null;
        awaitingContinuation = false;
        if (!admitted()) return;
        if (
          advance &&
          typeof advance === "object" &&
          !["error", "unavailable"].includes(state.player.status)
        ) {
          try {
            advance.authorize();
            stop();
          } catch {}
        }
        broadcast();
      });
  };
  const enrichEntry = (
    entryId: string,
    source: string,
    metadata: Metadata,
    catalogue = false
  ) => {
    assertAdmitted();
    const entry = state.queue.find(
      (item) => item.id === entryId && item.source === source
    );
    if (!entry) return;
    const { title, ...details } = metadata;
    if (details.collection && entry.collection)
      details.collection = entry.collection;
    const mediaId = playbackMediaId(entry);
    if (
      mediaId &&
      (catalogue || details.subtitle || details.description || details.creator)
    )
      persistProgress(() => {
        if (
          store.enrichHistorySource(mediaId, source, {
            ...(details.creator ? { creator: details.creator } : {}),
            ...(details.subtitle ? { subtitle: details.subtitle } : {}),
            ...(details.description
              ? { description: details.description }
              : {}),
            ...(details.thumbnail ? { thumbnail: details.thumbnail } : {}),
            ...(details.images ? { images: details.images } : {}),
            ...(catalogue && details.collection
              ? { collection: details.collection }
              : {}),
          })
        )
          invalidate("progress");
      });
    const next = {
      ...entry,
      ...details,
      ...(!catalogue && entry.thumbnail && (entry.subtitle || entry.description)
        ? { thumbnail: entry.thumbnail, images: entry.images }
        : {}),
      ...(entry.automaticTitle && title ? { title } : {}),
    };
    if (JSON.stringify(next) === JSON.stringify(entry)) return;
    saveQueue(
      Queue.update(queue, (item) => (item.id === entryId ? next : item))
    );
    persistProgress(() => progress.enrichEntry(next));
    broadcast();
  };
  const available = () => {
    assertAdmitted();
    if (state.player.status === "unavailable")
      throw new Error(state.player.error ?? "Nothing is playing this.");
  };
  const currentPlayback = (playbackId: string) => {
    available();
    if (playbackId !== state.player.playbackId)
      throw new Error("This isn't playing anymore.");
  };
  let rate: { playbackId: string; speed: number; holds: number } | undefined;
  const chosenPlayer = () =>
    rate && rate.playbackId === state.player.playbackId
      ? { ...state.player, speed: rate.speed }
      : state.player;
  let loaded: Extract<PlaybackCommand, { type: "load" }> | null = null;
  let progressContext:
    | { profileId: string; playedBy?: PlaybackActor }
    | undefined;
  const takeChapters = (chapters: MediaSource["chapters"]) => {
    if (!chapters || state.player.chapters?.length) return;
    if (typeof chapters === "function") {
      const signal = resolution?.signal;
      if (!signal) return;
      void chapters(signal).then(
        (found) => {
          if (!found.length || !admitted() || signal.aborted) return;
          takeChapters(found);
          broadcast();
        },
        () => undefined
      );
      return;
    }
    const entry = state.queue.find((item) => item.id === state.currentEntryId);
    const end = entry?.duration || state.player.duration || Infinity;
    state.player = {
      ...state.player,
      chapters: chapters.filter(({ startSec }) => startSec < end),
    };
  };
  let isNextReady = false;
  const send = (command: PlaybackCommand) => {
    isNextReady = false;
    let outbound = command;
    if (command.type === "load") {
      const { wire, mimeType } = onWire(command);
      const entry = state.queue.find(
        (item) => item.id === state.currentEntryId
      );
      const nextLoad =
        entry?.endless || isRadio(entry) || wire.radio
          ? {
              ...wire,
              mimeType,
              ...(wire.preferences
                ? { preferences: { ...wire.preferences, speed: 1 } }
                : {}),
            }
          : wire;
      outbound = nextLoad;
      loaded = nextLoad;
    }
    try {
      sendPlayer(outbound);
    } catch (error) {
      pendingAudioSelection = false;
      playIntent++;
      cancelContinuation();
      cancelRadioRetry();
      resolution?.abort();
      qualityResolution?.abort();
      finishProgress();
      state.playedBy = undefined;
      const message =
        error instanceof Error
          ? error.message
          : "The device playing this disconnected.";
      state.player = {
        ...state.player,
        lasting: undefined,
        playbackId: null,
        status: "unavailable",
        nowPlaying: null,
        error: message,
      };
      broadcast();
      throw new Error(message, { cause: error });
    }
  };
  const cancelReconnect = (message: string) => {
    if (!state.radioRetry || state.player.status !== "loading") return false;
    cancelRadioRetry();
    resolution?.abort();
    qualityResolution?.abort();
    state.player = {
      ...state.player,
      lasting: undefined,
      playbackId: SecureRandom.uuidV4Unsafe(),
      status: "error",
      nowPlaying: null,
      error: message,
    };
    send({ type: "stop" });
    return true;
  };
  const cancelWebRecovery = () => {
    if (!state.webRetry) return;
    const loadingNative = !webRecovery;
    webRecovery = null;
    playIntent++;
    awaitingContinuation = false;
    resolution?.abort();
    qualityResolution?.abort();
    state.webRetry = null;
    state.player = {
      ...state.player,
      lasting: undefined,
      playbackId: SecureRandom.uuidV4Unsafe(),
      status: "error",
      error: "Canceled. Play it again.",
    };
    if (loadingNative) send({ type: "stop" });
  };
  const recoverWeb = (failure: PlayerState) => {
    if (!expiry || Date.now() < expiry.at || activePlayIntent !== playIntent)
      return false;
    const recover = expiry.recover;
    expiry = undefined;
    const previous = chosenPlayer();
    const recovery = { paused: pendingPause ?? previous.status === "paused" };
    webRecovery = recovery;
    resolution?.abort();
    qualityResolution?.abort();
    const controller = (resolution = new AbortController());
    const intent = playIntent;
    const playbackId = SecureRandom.uuidV4Unsafe();
    if (pendingSeek?.playbackId === previous.playbackId)
      pendingSeek = { ...pendingSeek, playbackId };
    state.webRetry = { paused: recovery.paused };
    state.player = {
      ...previous,
      playbackId,
      status: "loading",
      buffering: false,
      error: null,
    };
    options.moved?.(previous.playbackId, playbackId);
    const current = () =>
      admitted() &&
      !controller.signal.aborted &&
      intent === playIntent &&
      state.player.playbackId === playbackId;
    const failed = (error: unknown) => {
      if (!current()) return;
      webRecovery = null;
      state.webRetry = null;
      state.player = {
        ...state.player,
        lasting: error instanceof UnavailableError || undefined,
        status: "error",
        error:
          error instanceof Error
            ? error.message
            : "The website stopped sending this. Try again.",
      };
      broadcast();
    };
    try {
      send({ type: "stop" });
    } catch {
      return true;
    }
    broadcast();
    void Promise.resolve()
      .then(() => {
        if (!current()) return null;
        return recover(controller.signal);
      })
      .then(async (fresh) =>
        !current()
          ? null
          : fresh && options.prepareRecoveredSource
            ? options.prepareRecoveredSource(
                fresh,
                playbackId,
                controller.signal
              )
            : fresh
      )
      .then((fresh) => {
        if (!current()) return;
        if (!fresh)
          throw new Error(
            failure.error || "The website stopped sending this. Try again."
          );
        const media = stripRecovered(fresh);
        webRecovery = null;
        webRetried = true;
        pendingPause = recovery.paused;
        progress.replaceTransport(previous.playbackId, playbackId);
        options.prepareAudio?.();
        send({
          type: "load",
          playbackId,
          ...media,
          startPosition:
            pendingSeek &&
            [previous.playbackId, playbackId].includes(pendingSeek.playbackId)
              ? pendingSeek.position
              : previous.position,
          paused: recovery.paused,
          subtitles: withAdded(media.subtitles),
          ...carried(previous),
          preferences: {
            ...state.preferences.profile,
            ...(previous.speed !== undefined ? { speed: previous.speed } : {}),
            ...state.preferences.device,
          },
        });
        takeChapters(media.chapters);
        broadcast();
      })
      .catch(failed);
    return true;
  };
  const failRadio = (
    error: string,
    _authorize: () => void = () => undefined,
    playedBy = state.playedBy
  ) => {
    if (!admitted()) return false;
    const entry = state.queue.find((item) => item.id === state.currentEntryId);
    if (!entry || !isRadio(entry)) return false;
    resolution?.abort();
    qualityResolution?.abort();
    finishProgress();
    state.radioRetry =
      activePlayIntent === playIntent
        ? radioRetry.schedule(() => {
            if (!admitted()) return;
            try {
              play(entry.id, 0, "retry", () => undefined, playedBy);
            } catch {}
          })
        : null;
    state.player = {
      ...state.player,
      lasting: undefined,
      playbackId: SecureRandom.uuidV4Unsafe(),
      status:
        state.radioRetry?.retryAt !== undefined &&
        state.radioRetry.retryAt !== null
          ? "loading"
          : "error",
      nowPlaying: null,
      seekable: false,
      tracks: [],
      chapters: [],
      error:
        state.radioRetry && state.radioRetry.retryAt === null
          ? `${error} Couch tried ${state.radioRetry.maximum} times.`
          : error,
    };
    try {
      send({ type: "stop" });
    } catch {
      return true;
    }
    broadcast();
    return true;
  };
  const assertCurrentPlay = (intent: number) => {
    if (intent !== reservation) throw new Error(PLAY_CANCELED);
  };
  const resetPlaybackForLoad = (
    entry: QueueEntry,
    reason: "play" | "next" | "retry" | "undoStop",
    playbackId: string
  ) => {
    if (reason === "retry")
      state.radioRetry = state.radioRetry
        ? { ...state.radioRetry, retryAt: null }
        : null;
    else cancelRadioRetry(entry.id === state.currentEntryId);
    if (reason === "play" || reason === "undoStop") reservation++;
    activePlayIntent = ++playIntent;
    webRecovery = null;
    state.webRetry = null;
    state.videoQualities = null;
    expiry = undefined;
    pendingPause = null;
    webRetried = false;
    resolution?.abort();
    qualityResolution?.abort();
    resolution = new AbortController();
    subtitleWarning = null;
    audioSelection = undefined;
    pendingAudioSelection = false;
    addedSubtitles = [];
    state.playedBy = undefined;
    state.currentEntryId = entry.id;
    state.presentationId =
      reason === "play" || reason === "undoStop" ? playbackId : null;
    state.player = {
      ...state.player,
      lasting: undefined,
      playbackId,
      status: "loading",
      buffering: false,
      position: 0,
      duration: null,
      seekable: false,
      tracks: [],
      chapters: [],
      speed: undefined,
      audioDelay: undefined,
      subtitleDelay: undefined,
      subtitleError: null,
      nowPlaying: null,
      error: null,
    };
  };
  const handlePlayFailure = (
    playbackId: string,
    authorize: () => void,
    playedBy: PlaybackActor | undefined,
    error: unknown
  ) => {
    if (!admitted() || state.player.playbackId !== playbackId) return;
    const message =
      error instanceof Error ? error.message : "Couch couldn't open this.";
    try {
      authorize();
      if (failRadio(message, authorize, playedBy)) return;
    } catch {
      cancelRadioRetry();
    }
    resolution?.abort();
    qualityResolution?.abort();
    try {
      send({ type: "stop" });
    } catch {
      return;
    }
    state.player = {
      ...state.player,
      status: "error",
      nowPlaying: null,
      error: message,
      lasting: error instanceof UnavailableError || undefined,
    };
    broadcast();
  };
  const startPositionFor = (
    currentEntry: QueueEntry,
    mediaStartPosition: number | undefined,
    startAt: number | undefined,
    resume: PlayerState | undefined
  ) => {
    if (resume?.seekable) return resume.position;
    if (mediaStartPosition !== undefined) return mediaStartPosition;
    const mediaId = playbackMediaId(currentEntry);
    const position =
      startAt ??
      (mediaId ? store.sharedProgress(mediaId)?.position : undefined);
    return position !== undefined && position > 0 ? position : undefined;
  };
  const beginEntryProgress = (
    currentEntry: QueueEntry,
    playbackId: string,
    profileId: string,
    playedBy: PlaybackActor | undefined
  ) => {
    const mediaId = playbackMediaId(currentEntry);
    const ownerProfileId = mediaId
      ? (store.progressOwner(mediaId) ?? profileId)
      : profileId;
    const actor = playedBy ? { ...playedBy } : undefined;
    progressContext = { profileId: ownerProfileId, playedBy: actor };
    progress.begin(currentEntry, playbackId, ownerProfileId, actor);
    return actor;
  };
  const applyLoadedSource = (
    entry: QueueEntry,
    playbackId: string,
    sourceMedia: MediaSource,
    details: {
      startAt?: number;
      authorize: () => void;
      playedBy?: PlaybackActor;
      profileId: string;
      preferences: NonNullable<SessionState["preferences"]>["profile"];
      resume?: PlayerState;
    }
  ) => {
    const {
      audioOnly: sourceAudioOnly,
      metadata,
      radio,
      subtitleWarning: warning,
      expiry: sourceExpiry,
      videoQualities,
      ...media
    } = sourceMedia;
    if (!admitted() || state.player.playbackId !== playbackId) return;
    audioOnly = sourceAudioOnly === true;
    state.videoQualities = videoQualities ?? null;
    details.authorize();
    subtitleWarning = warning ?? null;
    expiry = sourceExpiry;
    if (metadata || radio)
      enrichEntry(entry.id, entry.source, {
        ...metadata,
        ...(radio ? { kind: "radio", endless: true } : {}),
      });
    const currentEntry =
      state.queue.find((candidate) => candidate.id === entry.id) ?? entry;
    const startPosition = startPositionFor(
      currentEntry,
      media.startPosition,
      details.startAt,
      details.resume
    );
    const actor = beginEntryProgress(
      currentEntry,
      playbackId,
      details.profileId,
      details.playedBy
    );
    options.prepareAudio?.(currentEntry);
    const paused = pendingPause ?? details.resume?.status === "paused";
    send({
      type: "load",
      playbackId,
      ...media,
      ...(startPosition === undefined ? {} : { startPosition }),
      ...(paused ? { paused: true } : {}),
      ...(isRadio(currentEntry) ? { radio: true } : {}),
      preferences: { ...details.preferences, ...state.preferences.device },
    });
    state.player = {
      ...state.player,
      position: loaded?.startPosition ?? 0,
    };
    takeChapters(media.chapters);
    state.playedBy = actor;
    broadcast();
  };
  const prepareQueueForPlay = (
    entryId: string,
    selectedEntryIds: string[],
    proposedQueue: Queue.Queue<QueueEntry>,
    context: PlaybackContinuation | null | undefined,
    preserveContext: boolean
  ) => {
    const playing = checked(
      Queue.playNow(proposedQueue, entryId, selectedEntryIds)
    );
    const entry = Queue.current(playing);
    if (!entry) throw new Error("It's no longer in Up next.");
    options.prepareAudio?.(entry);
    const endedAt = listEnd(continuation, state.currentEntryId);
    const isOfList =
      !preserveContext || (context !== undefined && context !== continuation);
    audioOnly = false;
    progress.finish(true, (save) =>
      saveQueueCursor(
        entry.id,
        playing,
        preserveContext && context === undefined
          ? continuation
          : (context ?? null),
        () => persistProgress(save, true)
      )
    );
    if (isOfList) listEntryId = entry.id;
    awaitingContinuation = false;
    if (preserveContext && continuationResolution)
      continuationManualSources.push(entry.source);
    if (!preserveContext)
      cancelContinuation(
        endedAt !== undefined && listEnd(continuation, entry.id) === endedAt
      );
    return entry;
  };
  const startResolvingPlay = (
    entry: QueueEntry,
    playbackId: string,
    ready: { playbackId: string; media: MediaSource } | undefined,
    hadPlayback: boolean,
    details: {
      startAt?: number;
      authorize: () => void;
      playedBy?: PlaybackActor;
      profileId: string;
      preferences: NonNullable<SessionState["preferences"]>["profile"];
      resume?: PlayerState;
    }
  ) => {
    try {
      const source = ready?.media ??
        (resolution
          ? options.resolveSource?.(entry, playbackId, resolution.signal)
          : undefined) ?? {
          source: entry.source,
        };
      if (source instanceof Promise) {
        if (hadPlayback) send({ type: "stop" });
        void (async () => {
          try {
            applyLoadedSource(entry, playbackId, await source, details);
          } catch (reason) {
            handlePlayFailure(
              playbackId,
              details.authorize,
              details.playedBy,
              reason
            );
          }
        })();
      } else applyLoadedSource(entry, playbackId, source, details);
    } catch (reason) {
      handlePlayFailure(
        playbackId,
        details.authorize,
        details.playedBy,
        reason
      );
      throw reason;
    }
  };
  const play = (
    entryId: string,
    startAt?: number,
    reason: "play" | "next" | "retry" | "undoStop" = "play",
    authorize: () => void = () => undefined,
    playedBy?: PlaybackActor,
    selectedEntryIds: string[] = [],
    proposedQueue = queue,
    context?: PlaybackContinuation | null,
    preserveContext = false
  ) => {
    authorize();
    available();
    audioInterrupted = false;
    const entry = prepareQueueForPlay(
      entryId,
      selectedEntryIds,
      proposedQueue,
      context,
      preserveContext
    );
    const ready = reason === "next" ? options.takeNext?.(entry) : undefined;
    const playbackId = ready?.playbackId ?? SecureRandom.uuidV4Unsafe();
    const profileId = state.activeProfile.id;
    const preferences = { ...state.preferences.profile };
    const resume = reason === "undoStop" ? stopped?.player : undefined;
    forgetStop();
    const hadPlayback = state.player.status !== "idle";
    resetPlaybackForLoad(entry, reason, playbackId);
    options.entered?.();
    broadcast();
    if (!preserveContext && context === undefined && reason !== "retry")
      resolveContinuation(entry);
    startResolvingPlay(entry, playbackId, ready, hadPlayback, {
      startAt,
      authorize,
      playedBy,
      profileId,
      preferences,
      resume,
    });
  };
  const carried = (player: PlayerState) => {
    const audio =
      player.tracks?.filter((track) => track.kind === "audio") ?? [];
    const subtitles =
      player.tracks?.filter((track) => track.kind === "subtitle") ?? [];
    return {
      ...(audioSelection
        ? { audioTrack: audioSelection.index }
        : audio.length > 1
          ? { audioTrack: audio.find((track) => track.selected)?.index ?? 0 }
          : {}),
      ...(subtitles.length
        ? {
            subtitleTrack:
              subtitles.find((track) => track.selected)?.index ?? -1,
          }
        : {}),
      ...(player.subtitleDelay ? { subtitleDelay: player.subtitleDelay } : {}),
    };
  };
  const withAdded = (subtitles: ExternalSubtitle[] = []) => [
    ...subtitles,
    ...addedSubtitles.filter(
      (file) => !subtitles.some((item) => item.source === file.source)
    ),
  ];
  const started = () =>
    ["playing", "paused"].includes(state.player.status) ||
    (state.player.status === "loading" && state.player.buffering === true);
  const reopen = async (
    entry: QueueEntry,
    authorize: () => void,
    switchOver: (fresh: MediaSource) => void
  ) => {
    qualityResolution?.abort();
    const controller = (qualityResolution = new AbortController());
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(30_000),
    ]);
    const intent = playIntent;
    const previousId = state.player.playbackId;
    const playbackId = SecureRandom.uuidV4Unsafe();
    const current = () =>
      admitted() &&
      !signal.aborted &&
      intent === playIntent &&
      state.player.playbackId === previousId &&
      state.currentEntryId === entry.id &&
      started();
    try {
      const resolveSource = options.resolveSource;
      if (!resolveSource) throw new Error("This has only one quality.");
      const fresh = await resolveSource(entry, playbackId, signal);
      if (!current())
        throw new Error("What plays changed meanwhile. Try again.");
      authorize();
      options.prepareAudio?.(entry);
      switchOver(fresh);
      const previous = chosenPlayer();
      const paused = pendingPause ?? previous.status === "paused";
      const position =
        pendingSeek?.playbackId === previous.playbackId
          ? pendingSeek.position
          : positionNow();
      const {
        audioOnly: _audioOnly,
        metadata: _metadata,
        expiry: sourceExpiry,
        subtitleWarning: warning,
        startPosition: _startPosition,
        videoQualities,
        ...media
      } = fresh;
      resolution?.abort();
      resolution = controller;
      qualityResolution = null;
      activePlayIntent = ++playIntent;
      awaitingContinuation = false;
      webRecovery = null;
      state.webRetry = null;
      webRetried = false;
      expiry = sourceExpiry;
      pendingPause = loadsPaused = paused;
      subtitleWarning = warning ?? null;
      state.videoQualities = videoQualities ?? null;
      state.player = {
        ...previous,
        lasting: undefined,
        playbackId,
        status: paused ? "paused" : "loading",
        buffering: false,
        error: null,
        tracks: [],
      };
      progress.replaceTransport(
        previous.playbackId,
        playbackId,
        state.queue.find((item) => item.id === entry.id)
      );
      options.moved?.(previous.playbackId, playbackId);
      send({
        type: "load",
        playbackId,
        ...media,
        subtitles: withAdded(media.subtitles),
        paused,
        ...carried(previous),
        ...(entry.endless || fresh.metadata?.endless
          ? {}
          : { startPosition: position }),
        ...(isRadio(entry) ? { radio: true } : {}),
        preferences: {
          ...state.preferences.profile,
          ...(previous.speed === undefined ? {} : { speed: previous.speed }),
          ...state.preferences.device,
        },
      });
      takeChapters(media.chapters);
      broadcast();
    } finally {
      if (qualityResolution === controller) qualityResolution = null;
    }
  };
  const changeVideoQuality = async (
    action: Extract<Action, { type: "videoQuality" }>,
    authorize: () => void
  ) => {
    currentPlayback(action.playbackId);
    const entry = state.queue.find((item) => item.id === state.currentEntryId);
    if (
      !entry ||
      audioOnly ||
      !supportsCurrentVideoQuality(entry, state.player) ||
      !options.resolveSource
    )
      throw new Error("This has only one quality.");
    await reopen({ ...entry, quality: action.quality }, authorize, (fresh) => {
      if (fresh.audioOnly || fresh.radio)
        throw new Error("This has only one quality.");
      saveQueue(
        Queue.update(queue, (item) =>
          item.id === entry.id ? { ...item, quality: action.quality } : item
        )
      );
    });
  };
  const stop = () => {
    forgetStop();
    finishProgress(true);
    try {
      store.savePlaybackContinuation(null);
    } catch {
      state.queueError = STORAGE_ERROR("Autoplay");
    }
    continuation = null;
    cancelContinuation();
    audioOnly = false;
    webRecovery = null;
    state.webRetry = null;
    state.videoQualities = null;
    expiry = undefined;
    webRetried = false;
    pendingPause = null;
    audioInterrupted = false;
    playIntent++;
    reservation++;
    cancelRadioRetry();
    resolution?.abort();
    qualityResolution?.abort();
    state.playedBy = undefined;
    state.currentEntryId = null;
    state.presentationId = null;
    subtitleWarning = null;
    addedSubtitles = [];
    state.player = {
      ...state.player,
      lasting: undefined,
      playbackId: null,
      status: state.player.status === "unavailable" ? "unavailable" : "loading",
      buffering: false,
      position: 0,
      duration: null,
      seekable: false,
      tracks: [],
      chapters: [],
      speed: undefined,
      audioDelay: undefined,
      subtitleDelay: undefined,
      subtitleError: null,
      nowPlaying: null,
      error: state.player.status === "unavailable" ? state.player.error : null,
    };
    if (state.player.status !== "unavailable") send({ type: "stop" });
    broadcast();
  };
  const withAutoplay = () => ({
    ...queue,
    autoplay:
      state.preferences?.profile.autoplay !== false
        ? (continuation ?? undefined)
        : undefined,
  });
  const upNext = () => {
    const after = Queue.next(withAutoplay());
    return after ? Queue.current(after) : undefined;
  };
  const advanceNext = (
    authorize: () => void = () => undefined,
    playedBy?: PlaybackActor
  ) => {
    const after = Queue.next(withAutoplay());
    if (!after) return false;
    const { autoplay, ...following } = after;
    const entry = Queue.current(following);
    if (!entry) return false;
    const manual = Queue.upNext(queue)[0] === entry;
    play(
      entry.id,
      undefined,
      "next",
      authorize,
      playedBy,
      [],
      following,
      manual
        ? afterManualEntry(entry)
        : continuation && autoplay
          ? { ...continuation, entries: autoplay.entries }
          : null,
      manual
    );
    return true;
  };
  const next = (
    authorize: () => void = () => undefined,
    playedBy?: PlaybackActor
  ) => {
    reservation++;
    if (!advanceNext(authorize, playedBy)) {
      if (
        continuationResolution &&
        state.preferences?.profile.autoplay !== false
      )
        awaitingContinuation = { authorize, playedBy };
      else stop();
    }
  };
  const end = (required: boolean) => {
    quiescing = true;
    forgetStop();
    for (const { timer } of removedEntries.values()) clearTimeout(timer);
    removedEntries.clear();
    cancelContinuation();
    playIntent++;
    cancelRadioRetry();
    resolution?.abort();
    qualityResolution?.abort();
    state.player.playbackId = null;
    state.playedBy = undefined;
    finishProgress(false, required);
  };

  const playNewEntries = (
    entries: QueueEntry[],
    {
      intent,
      startAt,
      authorize = () => undefined,
      playedBy,
      continuation: context,
    }: {
      intent?: number;
      startAt?: number;
      authorize?: () => void;
      playedBy?: PlaybackActor;
      continuation?: PlaybackContinuation | null;
    } = {}
  ) => {
    assertAdmitted();
    authorize();
    if (intent !== undefined) assertCurrentPlay(intent);
    if (!entries.length) throw new Error("This list is empty.");
    const added = entries.map((entry) => ({
      ...entry,
      addedBy: playedBy ? { ...playedBy } : entry.addedBy,
    }));
    const [first] = added;
    if (!first) throw new Error("This list is empty.");
    play(
      first.id,
      startAt,
      "play",
      authorize,
      playedBy,
      added.map((entry) => entry.id),
      checked(Queue.add(queue, added)),
      context
    );
    return added;
  };
  const renameActor = (actor: PlaybackActor) => {
    const name = store.device(actor.deviceId)?.name;
    return name && name !== actor.name ? { ...actor, name } : actor;
  };
  const reloadStartPosition = (
    playbackId: string | null,
    held?: { paused: boolean; pauses: number; position: number }
  ) =>
    held && pendingSeek?.playbackId === playbackId
      ? pendingSeek.position
      : (held?.position ?? positionNow());
  const reloadPaused = (
    status: PlayerState["status"],
    held?: { paused: boolean; pauses: number; position: number }
  ) =>
    pendingPause ??
    (held?.pauses === pauses ? held.paused : status === "paused");
  const handleQueueCommand = (
    action: Extract<
      Action,
      {
        type:
          | "enqueue"
          | "remove"
          | "clearUpNext"
          | "restoreRemoved"
          | "unqueue"
          | "move"
          | "play";
      }
    >,
    authorize: () => void,
    playedBy?: PlaybackActor
  ) => {
    switch (action.type) {
      case "enqueue": {
        if (action.playNow) available();
        const entry = {
          ...action.entry,
          title: action.entry.title.trim(),
          addedBy: playedBy ? { ...playedBy } : undefined,
        };
        if (action.playNow)
          playNewEntries([entry], { startAt: 0, authorize, playedBy });
        else {
          saveQueue(checked(Queue.add(queue, [entry], action.placement)));
          broadcast();
        }
        break;
      }
      case "remove": {
        const { queue: rest, removed } = checked(
          Queue.remove(queue, [action.entryId])
        );
        saveQueue(rest);
        offerUndo(action.entryId, removed);
        if (state.currentEntryId === action.entryId) stop();
        else broadcast();
        break;
      }
      case "clearUpNext": {
        const waiting = Queue.upNext(queue).map((item) => item.id);
        const [firstWaiting] = waiting;
        if (!firstWaiting) break;
        const { queue: rest, removed } = checked(Queue.remove(queue, waiting));
        saveQueue(rest);
        offerUndo(firstWaiting, removed);
        broadcast();
        break;
      }
      case "restoreRemoved": {
        const undo = removedEntries.get(action.token);
        if (!undo) throw new Error(TOO_LATE);
        saveQueue(checked(Queue.undoRemove(queue, undo.removed)));
        clearTimeout(undo.timer);
        removedEntries.delete(action.token);
        broadcast();
        break;
      }
      case "unqueue": {
        const taken = new Set(action.entryIds);
        const waiting = Queue.upNext(queue)
          .map((item) => item.id)
          .filter((id) => taken.has(id));
        if (!waiting.length) throw new Error(TOO_LATE);
        saveQueue(checked(Queue.remove(queue, waiting)).queue);
        broadcast();
        break;
      }
      case "move": {
        const moved = Queue.move(queue, action.entryId, action.beforeEntryId);
        if (Result.isFailure(moved))
          throw new Error("Up next changed. Try the move again.");
        saveQueue(moved.success);
        broadcast();
        break;
      }
      case "play": {
        const { autoplay, ...playing } = checked(
          Queue.playNow(withAutoplay(), action.entryId)
        );
        const picked = !queue.entries.some(
          (item) => item.id === action.entryId
        );
        play(
          action.entryId,
          action.fromStart ? 0 : undefined,
          "play",
          authorize,
          playedBy,
          [],
          playing,
          picked && continuation && autoplay
            ? { ...continuation, entries: autoplay.entries }
            : undefined
        );
        break;
      }
    }
  };
  const handleSettingsCommand = (
    action: Extract<
      Action,
      { type: "preferences" | "savePlaybackDefault" | "audioDelay" }
    >
  ) => {
    if (action.type === "audioDelay") {
      currentPlayback(action.playbackId);
      store.saveAudioDelay(action.delay);
      state.preferences = {
        ...state.preferences,
        device: { audioDelay: action.delay },
      };
      broadcast();
      send(action);
      return;
    }
    if (action.profileId !== state.activeProfile.id)
      throw new Error("Something changed meanwhile. Try again.");
    if (action.type === "savePlaybackDefault")
      currentPlayback(action.playbackId);
    const patch =
      action.type === "preferences"
        ? action.preferences
        : playbackDefault(chosenPlayer(), action.setting);
    if (!patch) throw new Error("Can't save this as a default.");
    const profile = { ...state.preferences.profile, ...patch };
    store.saveProfilePreferences(action.profileId, profile);
    state.preferences = { ...state.preferences, profile };
    broadcast();
  };
  const handlePauseCommand = (action: Extract<Action, { type: "pause" }>) => {
    currentPlayback(action.playbackId);
    if (!action.paused) {
      options.prepareAudio?.();
      audioInterrupted = false;
      state.player.error = null;
    }
    pendingPause = action.paused;
    pauses++;
    if (state.webRetry) {
      state.webRetry = { paused: action.paused };
      broadcast();
    }
    if (webRecovery) {
      webRecovery.paused = action.paused;
      return;
    }
    if (!action.paused && loadsPaused && state.player.status === "paused") {
      state.player = { ...state.player, status: "loading" };
      broadcast();
    }
    send(action);
  };
  const handleTrackCommand = (action: Extract<Action, { type: "track" }>) => {
    currentPlayback(action.playbackId);
    if (
      !(action.kind === "subtitle" && action.index === -1) &&
      !state.player.tracks?.some(
        (track) => track.kind === action.kind && track.index === action.index
      )
    )
      throw new Error("This doesn't have that audio or subtitle.");
    send(action);
    if (action.kind !== "audio") return;
    const track = state.player.tracks?.find(
      (one) => one.kind === "audio" && one.index === action.index
    );
    if (!track) return;
    audioSelection = {
      index: track.index,
      language: track.language,
      label: track.label,
    };
    pendingAudioSelection = true;
  };
  const handleSeekCommand = (action: Extract<Action, { type: "seek" }>) => {
    currentPlayback(action.playbackId);
    if (!state.player.seekable) throw new Error("You can't skip in this one.");
    const from =
      pendingSeek?.playbackId === action.playbackId
        ? pendingSeek.position
        : state.player.position;
    const position = Math.max(
      0,
      Math.min(
        action.position + (action.relative ? from : 0),
        state.player.duration ?? Infinity
      )
    );
    send({ type: "seek", playbackId: action.playbackId, position });
    pendingSeek =
      position !== state.player.position ||
      pendingSeek?.playbackId === action.playbackId
        ? {
            playbackId: action.playbackId,
            position,
            from: state.player.position,
          }
        : null;
    progress.seek(position);
  };
  const handleStopCommand = (action: Extract<Action, { type: "stop" }>) => {
    if (action.playbackId !== undefined) currentPlayback(action.playbackId);
    const { currentEntryId } = state;
    const player = chosenPlayer();
    stop();
    if (!currentEntryId || !player.playbackId) return;
    const timer = setTimeout(() => {
      stopped = undefined;
      broadcast();
    }, undoMs).unref();
    stopped = { entryId: currentEntryId, player, timer };
  };
  const syncAudioSelection = (observed: PlayerState) => {
    const requestedAudio = pendingAudioSelection ? audioSelection : null;
    const audio =
        observed.tracks?.filter((track) => track.kind === "audio") ?? [],
      selected = audio.find((track) => track.selected);
    const matchedSelection =
      selected &&
      audioSelection &&
      (audioSelection.language || audioSelection.label !== "Audio"
        ? selected.language === audioSelection.language &&
          selected.label === audioSelection.label
        : selected.index === audioSelection.index);
    if (
      ["error", "unavailable", "idle", "ended"].includes(observed.status) ||
      matchedSelection
    )
      pendingAudioSelection = false;
    if (
      !pendingAudioSelection &&
      selected &&
      (audio.length > 1 ||
        selected.index > 0 ||
        selected.language ||
        (selected.label && selected.label !== "Audio"))
    )
      audioSelection = {
        index: selected.index,
        language: selected.language,
        label: selected.label,
      };
    return requestedAudio;
  };
  const settlePendingTransport = (observed: PlayerState) => {
    if (!["playing", "paused"].includes(observed.status)) return;
    if (
      pendingSeek?.playbackId === observed.playbackId &&
      Math.abs(observed.position - pendingSeek.position) <= 2 &&
      (pendingSeek.position < pendingSeek.from
        ? observed.position < pendingSeek.from
        : pendingSeek.position > pendingSeek.from
          ? observed.position > pendingSeek.from
          : observed.position !== pendingSeek.from)
    )
      pendingSeek = null;
    if (pendingPause === (observed.status === "paused")) pendingPause = null;
    state.webRetry = null;
  };
  const handleTerminalObservation = (
    observed: PlayerState,
    wasUnavailable: boolean,
    ended: boolean
  ) => {
    if ((observed.status === "unavailable" && !wasUnavailable) || ended) {
      playIntent++;
      qualityResolution?.abort();
    }
    if (observed.status === "unavailable") {
      cancelContinuation();
      cancelRadioRetry();
      resolution?.abort();
      qualityResolution?.abort();
    }
    if (["unavailable", "error", "idle"].includes(observed.status)) {
      state.playedBy = undefined;
      if (observed.broken)
        persistProgress(() =>
          progress.stepBack(loaded?.startPosition ?? 0, observed.duration)
        );
      finishProgress();
    }
  };
  const reloadSpeed = (playbackId: string | null) =>
    rate?.playbackId === playbackId && rate.holds ? 2 : chosenPlayer().speed;
  const resumeProgressOnRetry = (
    entry: QueueEntry | undefined,
    playbackId: string
  ) => {
    if (!entry || !progressContext) return;
    progress.begin(
      entry,
      playbackId,
      progressContext.profileId,
      progressContext.playedBy
    );
    state.playedBy = progressContext.playedBy
      ? { ...progressContext.playedBy }
      : undefined;
  };
  const handleTransportCommand = (
    action: Extract<
      Action,
      {
        type:
          | "pause"
          | "speed"
          | "subtitleDelay"
          | "track"
          | "seek"
          | "mute"
          | "next"
          | "stop"
          | "undoStop";
      }
    >,
    authorize: () => void,
    playedBy?: PlaybackActor
  ) => {
    switch (action.type) {
      case "pause":
        handlePauseCommand(action);
        break;
      case "speed":
        currentPlayback(action.playbackId);
        rate = {
          playbackId: action.playbackId,
          speed: action.speed,
          holds: 0,
        };
        send(action);
        break;
      case "subtitleDelay":
        currentPlayback(action.playbackId);
        send(action);
        break;
      case "track":
        handleTrackCommand(action);
        break;
      case "seek":
        handleSeekCommand(action);
        break;
      case "mute":
        throw new Error("Mute isn't available on this Couch.");
      case "next":
        currentPlayback(action.playbackId);
        next(authorize, playedBy);
        break;
      case "stop":
        handleStopCommand(action);
        break;
      case "undoStop":
        if (
          !stopped ||
          stopped.changed ||
          stopped.player.playbackId !== action.stoppedId
        )
          throw new Error(TOO_LATE);
        play(stopped.entryId, undefined, "undoStop", authorize, playedBy);
        break;
    }
  };
  const handleAudioInterrupted = (observed: PlayerState) => {
    if (
      observed.playbackId === state.player.playbackId &&
      observed.status === "paused"
    ) {
      const paused = { ...observed, volume: state.player.volume };
      state.player = { ...paused, error: state.player.error };
      publishState(true);
      persistProgress(() => progress.observe(paused));
      options.observe?.(paused);
    }
  };
  const resumeRecoveredProgress = (
    observed: PlayerState,
    recovered: boolean
  ) => {
    const resumed = state.queue.find(
      (entry) => entry.id === state.currentEntryId
    );
    if (
      !recovered ||
      progress.mediaId ||
      !progressContext ||
      !resumed ||
      !observed.playbackId
    )
      return;
    progress.begin(
      resumed,
      observed.playbackId,
      progressContext.profileId,
      progressContext.playedBy
    );
    state.playedBy = progressContext.playedBy
      ? { ...progressContext.playedBy }
      : undefined;
  };
  const prepareObservedPlayer = (player: PlayerState) => {
    let observed =
      player.playbackId === state.player.playbackId
        ? { ...player, chapters: state.player.chapters }
        : player;
    loadsPaused =
      observed.status === "loading" &&
      !observed.buffering &&
      state.player.status === "paused" &&
      pendingPause !== false;
    if (loadsPaused) observed = { ...state.player, error: null };
    if (
      rate &&
      (rate.playbackId !== observed.playbackId ||
        (!rate.holds && rate.speed === observed.speed))
    )
      rate = undefined;
    const requestedAudio = syncAudioSelection(observed);
    const wasUnavailable = state.player.status === "unavailable";
    const recovered =
      ["playing", "paused"].includes(observed.status) &&
      observed.playbackId !== null &&
      observed.playbackId === failedPlaybackId;
    if (observed.status === "error") failedPlaybackId = observed.playbackId;
    else if (recovered) failedPlaybackId = null;
    const earlyEnd =
      observed.status === "ended" &&
      observed.duration !== null &&
      observed.position + 2 < observed.duration;
    if (earlyEnd && webRetried) observed = { ...observed, status: "error" };
    const ended =
      observed.status === "ended" && state.player.status !== "ended";
    return {
      observed,
      requestedAudio,
      wasUnavailable,
      recovered,
      earlyEnd,
      ended,
    };
  };
  const commitObservedPlayer = (
    observed: PlayerState,
    recovered: boolean,
    suppressClock: boolean
  ) => {
    state.player = {
      ...observed,
      broken: undefined,
      ...(options.systemAudio
        ? { volume: state.systemAudio?.volume ?? state.player.volume }
        : {}),
      ...(["unavailable", "error", "idle", "ended"].includes(observed.status)
        ? { nowPlaying: null }
        : {}),
      ...(subtitleWarning
        ? { subtitleError: observed.subtitleError || subtitleWarning }
        : {}),
    };
    resumeRecoveredProgress(observed, recovered);
    try {
      progress.observe(observed);
    } catch {
      state.progressError = STORAGE_ERROR("your progress");
    }
    options.observe?.(state.player);
    const left = suppressClock
        ? Infinity
        : (observed.duration ?? Infinity) - observed.position,
      entry = observed.status === "playing" && left < aheadSeconds && upNext();
    if (entry) options.comesNext?.(entry);
    broadcast(true, suppressClock);
  };
  const shouldObservePlayer = (player: PlayerState) => {
    if (!admitted()) return false;
    if (player.status === "idle" && player.playbackId === null)
      options.stopped?.(
        ["loading", "playing", "paused"].includes(state.player.status)
          ? state.player.playbackId
          : null
      );
    if (player.status === "unavailable") audioInterrupted = false;
    if (audioInterrupted) {
      handleAudioInterrupted(
        player.playbackId === state.player.playbackId
          ? { ...player, chapters: state.player.chapters }
          : player
      );
      return false;
    }
    return (
      player.status === "unavailable" ||
      player.playbackId === state.player.playbackId
    );
  };
  const maybeRecoverObserved = (
    observed: PlayerState,
    earlyEnd: boolean,
    requestedAudio: AudioSelection | null | undefined
  ) => {
    if ((observed.status === "error" || earlyEnd) && recoverWeb(observed)) {
      if (requestedAudio) {
        audioSelection = requestedAudio;
        pendingAudioSelection = true;
      }
      return true;
    }
    return false;
  };
  const maybeAdvanceAfterEnd = (earlyEnd: boolean) => {
    const manual =
      state.queue[
        state.queue.findIndex((item) => item.id === state.currentEntryId) + 1
      ];
    try {
      if (manual || !earlyEnd || isNextReady) {
        if (
          !advanceNext() &&
          continuationResolution &&
          state.preferences?.profile.autoplay !== false
        )
          awaitingContinuation = "ended";
      }
    } catch {}
  };

  return {
    evening: () => [
      ...state.queue,
      ...(state.autoplay?.enabled ? (continuation?.entries ?? []) : []),
    ],
    autoplayPage(offset: number) {
      const entries = continuation?.entries ?? [];
      return {
        entries: entries.slice(offset, offset + AUTOPLAY_PAGE),
        total: entries.length,
      };
    },
    audioSelection: () => audioSelection,
    updateSystemAudio(audio: SoundRouteState) {
      state.systemAudio = audio;
      if (audio.volume !== null) state.player.volume = audio.volume;
      if (admitted()) invalidate("sound");
      else broadcast();
    },
    saveAudioDelay(delay: number) {
      store.saveAudioDelay(delay);
      state.preferences = {
        ...state.preferences,
        device: { audioDelay: delay },
      };
      if (
        state.player.playbackId &&
        ["loading", "playing", "paused"].includes(state.player.status)
      )
        send({
          type: "audioDelay",
          playbackId: state.player.playbackId,
          delay,
        });
      broadcast();
    },
    audioLost(error: string) {
      if (!admitted() || audioInterrupted) return;
      cancelContinuation();
      audioInterrupted = true;
      webRecovery = null;
      state.webRetry = null;
      expiry = undefined;
      webRetried = false;
      pendingPause = null;
      playIntent++;
      cancelRadioRetry();
      resolution?.abort();
      qualityResolution?.abort();
      finishProgress();
      if (state.player.playbackId && state.player.seekable && started()) {
        send({ type: "audioPause" });
        state.player = {
          ...state.player,
          status: "paused",
          buffering: false,
          error,
        };
      } else {
        state.player = {
          ...state.player,
          lasting: undefined,
          playbackId: SecureRandom.uuidV4Unsafe(),
          status: "error",
          nowPlaying: null,
          error,
        };
        send({ type: "stop" });
      }
      broadcast();
    },
    updateRadioProgramme(playbackId: string, programme: RadioProgramme | null) {
      if (
        !admitted() ||
        playbackId !== state.player.playbackId ||
        !["playing", "paused"].includes(state.player.status)
      )
        return;
      if (state.radioProgramme === programme) return;
      state.radioProgramme = programme;
      broadcast();
    },
    pictureQualities(
      playbackId: string,
      labels: MediaSource["videoQualities"]
    ) {
      const quality = state.queue.find(
        (item) => item.id === state.currentEntryId
      )?.quality;
      const current = !quality || quality === "auto" ? "1080p" : quality;
      if (
        !labels ||
        state.player.playbackId !== playbackId ||
        state.videoQualities?.[current]
      )
        return false;
      state.videoQualities = labels;
      return true;
    },
    reload(
      media?: Pick<
        MediaSource,
        | "source"
        | "mimeType"
        | "audioSource"
        | "hls"
        | "mpegts"
        | "mpv"
        | "videoQualities"
      >,
      retry = false,
      held?: { paused: boolean; pauses: number; position: number }
    ) {
      const { playbackId, status } = state.player;
      const activeStatus =
        ["loading", "playing", "paused"].includes(status) ||
        (retry && status === "error");
      if (!loaded || loaded.playbackId !== playbackId || !activeStatus) return;
      const speed = reloadSpeed(playbackId);
      const entry = state.queue.find(
        (item) => item.id === state.currentEntryId
      );
      const live = loaded.radio || entry?.endless;
      if (retry && status === "error")
        resumeProgressOnRetry(entry, loaded.playbackId);
      if (media) state.videoQualities = media.videoQualities ?? null;
      const {
        startPosition: _start,
        videoQualities: _videoQualities,
        ...command
      } = {
        ...loaded,
        ...media,
      };
      send({
        ...command,
        ...(live
          ? {}
          : { startPosition: reloadStartPosition(playbackId, held) }),
        paused: reloadPaused(status, held),
        subtitles: withAdded(command.subtitles),
        ...carried(state.player),
        ...(speed && command.preferences
          ? { preferences: { ...command.preferences, speed } }
          : {}),
      });
    },
    wait(message: string, brokeOff = false) {
      const { status } = state.player;
      if (
        !["loading", "playing", "paused"].includes(status) &&
        !(brokeOff && status === "error")
      )
        return;
      pendingPause = null;
      loadsPaused = false;
      state.player = {
        ...state.player,
        status: "paused",
        buffering: false,
        error: message,
      };
      broadcast();
    },
    async move(
      switchOver: () => void,
      authorize: () => void = () => undefined
    ) {
      assertAdmitted();
      const entry = state.queue.find(
        (item) => item.id === state.currentEntryId
      );
      if (entry && state.player.status === "loading" && !started())
        throw new Error("Wait until it plays here, then play it there.");
      const opened = loaded?.playbackId === state.player.playbackId;
      if (!entry || !opened || !started() || !options.resolveSource) {
        switchOver();
        broadcast();
        return;
      }
      await reopen(entry, authorize, switchOver);
    },
    viewing(
      profile: WatchingProfile,
      preferences: NonNullable<SessionState["preferences"]>,
      reset = false
    ) {
      state.activeProfile = profile;
      state.preferences = preferences;
      if (reset) {
        playIntent++;
        reservation++;
        cancelContinuation();
        continuation = null;
        state.progressError = null;
        cancelRadioRetry();
      }
      broadcast();
    },
    renamed() {
      if (state.playedBy) state.playedBy = renameActor(state.playedBy);
      if (progressContext?.playedBy)
        progressContext.playedBy = renameActor(progressContext.playedBy);
      if (
        state.queue.some(
          (entry) =>
            entry.addedBy && renameActor(entry.addedBy) !== entry.addedBy
        )
      ) {
        show(
          Queue.update(queue, (entry) =>
            entry.addedBy
              ? { ...entry, addedBy: renameActor(entry.addedBy) }
              : entry
          )
        );
        try {
          store.saveQueue(state.queue, state.queueCursorEntryId);
        } catch {}
      }
      broadcast();
    },
    busy: (mediaId?: string) =>
      ["loading", "playing", "paused"].includes(state.player.status) &&
      (mediaId === undefined || progress.mediaId === mediaId),
    forget(mediaId: string) {
      progress.discard(mediaId);
    },
    forgetProfile(id: string) {
      progress.forgetProfile(id);
      if (progressContext?.profileId === id) progressContext = undefined;
    },
    finish() {
      finishProgress(false, true);
    },
    notice(
      actor: PlaybackActor,
      text: string,
      kind?: NonNullable<SessionState["activity"]>["kind"],
      target?: string
    ) {
      const activity = (state.activity = {
        id: SecureRandom.uuidV4Unsafe(),
        actor,
        text,
        kind,
        ...(target ? { target } : {}),
      });
      broadcast();
      setImmediate(() => {
        if (state.activity === activity) state.activity = undefined;
      });
    },
    endSource(sourceId: string) {
      let changed = false;
      for (const [token, { removed, timer }] of removedEntries)
        if (
          removed.entries.some(({ entry }) => entry.liveSourceId === sourceId)
        ) {
          clearTimeout(timer);
          removedEntries.delete(token);
          if (state.queueRemoval?.token === token)
            state.queueRemoval = undefined;
          changed = true;
        }
      const ended = state.queue.filter(
        (entry) => entry.liveSourceId === sourceId
      );
      if (!ended.length) {
        if (changed) broadcast();
        return;
      }
      const current =
        state.queue.find((entry) => entry.id === state.currentEntryId)
          ?.liveSourceId === sourceId;
      saveQueue(
        checked(
          Queue.remove(
            queue,
            ended.map((entry) => entry.id)
          )
        ).queue,
        current
      );
      if (current) stop();
      else broadcast();
    },
    holdSpeed(playbackId: string) {
      currentPlayback(playbackId);
      const entry = state.queue.find(
        (item) => item.id === state.currentEntryId
      );
      const speed = chosenPlayer().speed ?? 1;
      if (
        !entry ||
        entry.endless ||
        isRadio(entry) ||
        !state.player.seekable ||
        speed >= 2
      )
        return;
      if (!started() || state.player.status === "paused") return;
      const hold =
        rate?.playbackId === playbackId
          ? rate
          : { playbackId, speed, holds: 0 };
      rate = hold;
      if (hold.holds++ === 0) send({ type: "speed", playbackId, speed: 2 });
      return {
        playbackId,
        release() {
          hold.holds--;
          if (
            rate !== hold ||
            hold.holds ||
            !admitted() ||
            state.player.playbackId !== playbackId
          )
            return;
          send({ type: "speed", playbackId, speed: hold.speed });
        },
      };
    },
    get pendingTransport() {
      const { playbackId } = state.player;
      return (
        pendingPause !== null ||
        rate?.playbackId === playbackId ||
        pendingSeek?.playbackId === playbackId
      );
    },
    get isPaused() {
      return pendingPause ?? state.player.status === "paused";
    },
    get pauses() {
      return pauses;
    },
    get position() {
      return positionNow();
    },
    get upNext() {
      return upNext();
    },
    get stoppedId() {
      return stopped?.player.playbackId;
    },
    canRestore: (token: string) => removedEntries.has(token),
    get holdsRemoval() {
      return removedEntries.size > 0;
    },
    get state() {
      return structuredClone(state);
    },
    get clock() {
      return publishedClock;
    },
    enrichEntry,
    prepared(playbackId: string, media: MediaSource) {
      const preferences = {
        ...state.preferences.profile,
        ...state.preferences.device,
      };
      sendPlayer({
        type: "next",
        load: onWire({ type: "load", playbackId, ...media, preferences }).wire,
      });
      isNextReady = true;
    },
    loadQueue(
      entries: QueueEntry[],
      mode: "append" | "replace" | "play",
      authorize: () => void = () => undefined,
      playedBy?: PlaybackActor,
      placement?: "next",
      contextTitle = "Playlist"
    ) {
      assertAdmitted();
      authorize();
      if (mode === "play") {
        available();
        if (!entries.length) throw new Error("This list is empty.");
      }
      if (entries.length + (mode === "append" ? state.queue.length : 0) > 500)
        throw new Error(QUEUE_FULL);
      const added = entries.map((entry) => ({
        ...entry,
        id: SecureRandom.uuidV4Unsafe(),
        ...(playedBy ? { addedBy: { ...playedBy } } : {}),
      }));
      if (mode === "play") {
        const [first] = added;
        try {
          playNewEntries(added.slice(0, 1), {
            startAt: 0,
            authorize,
            playedBy,
            continuation: { title: contextTitle, entries: added.slice(1) },
          });
        } catch (error) {
          if (first && state.currentEntryId === first.id && !state.radioRetry)
            stop();
          throw error;
        }
      } else {
        if (mode === "replace") persistProgress(progress.checkpoint, true);
        saveQueue(
          checked(
            mode === "append"
              ? Queue.add(queue, added, placement)
              : Queue.createQueue(added)
          )
        );
        if (mode === "replace") stop();
        else broadcast();
      }
      return added;
    },
    addSubtitle(
      playbackId: string,
      subtitle: { source: string; title: string; language?: string }
    ) {
      currentPlayback(playbackId);
      if (!["playing", "paused"].includes(state.player.status))
        throw new Error("Wait until it plays, then add subtitles.");
      addedSubtitles = [...addedSubtitles, subtitle];
      send({ type: "addSubtitle", playbackId, ...subtitle });
    },
    playNewEntries,
    async extendContinuation(
      lastEntryId: string,
      later: Promise<QueueEntry[]>
    ) {
      continuationResolution?.abort();
      const controller = new AbortController();
      continuationResolution = controller;
      listPart = controller;
      continuationManualSources = [];
      broadcast();
      const entries = await later.catch(() => []);
      if (listPart === controller) listPart = null;
      if (continuationResolution !== controller) return false;
      continuationResolution = null;
      const advance = awaitingContinuation;
      awaitingContinuation = false;
      const extended = admitted() && extendWith(lastEntryId, entries);
      broadcast();
      if (!admitted()) return false;
      if (advance === "ended" && state.player.status === "ended") advanceNext();
      else if (
        advance &&
        typeof advance === "object" &&
        !["error", "unavailable"].includes(state.player.status)
      ) {
        advance.authorize();
        if (!advanceNext(advance.authorize, advance.playedBy)) stop();
      }
      return extended;
    },
    reservePlay() {
      available();
      qualityResolution?.abort();
      if (state.webRetry) {
        cancelWebRecovery();
        broadcast();
      }
      if (cancelReconnect("Something else started instead.")) broadcast();
      playIntent++;
      return ++reservation;
    },
    playIfCurrent(
      intent: number,
      entryId: string,
      startAt?: number,
      authorize: () => void = () => undefined,
      playedBy?: PlaybackActor,
      selectedEntryIds: string[] = []
    ) {
      assertCurrentPlay(intent);
      play(entryId, startAt, "play", authorize, playedBy, selectedEntryIds);
    },
    playHistory(
      mediaId: string,
      startAt?: number,
      authorize: () => void = () => undefined,
      playedBy?: PlaybackActor,
      selection?: HistorySelection
    ) {
      authorize();
      available();
      if (!store.sharedProgress(mediaId))
        throw new ViewingError("It's no longer in Played.", 404);
      const place = Queue.current(queue);
      const atPlace = !!place && playbackMediaId(place) === mediaId;
      const existing = atPlace
        ? place
        : state.queue.find((entry) => playbackMediaId(entry) === mediaId);
      const saved = existing ?? store.historySource(mediaId);
      if (!saved || playbackMediaId(saved) !== mediaId)
        throw new ViewingError(
          "Couch doesn't know this anymore. Search for it again.",
          409
        );
      if ((!existing || selection) && state.queue.length >= 500)
        throw new ViewingError(QUEUE_FULL, 409);
      const entry =
        existing && !selection
          ? existing
          : {
              ...saved,
              id: SecureRandom.uuidV4Unsafe(),
              ...(selection
                ? {
                    collection: selection.collection,
                    ...(selection.quality
                      ? { quality: selection.quality }
                      : {}),
                  }
                : {}),
            };
      if (existing && !selection)
        play(
          entry.id,
          startAt,
          "play",
          authorize,
          playedBy,
          [],
          queue,
          (atPlace && continuation) || undefined
        );
      else playNewEntries([entry], { startAt, authorize, playedBy });
    },
    close() {
      if (!quiescing) end(false);
    },
    invalidate,
    command(
      action: Action,
      authorize: () => void = () => undefined,
      playedBy?: PlaybackActor
    ) {
      assertAdmitted();
      authorize();
      if (isQueueAction(action))
        return handleQueueCommand(action, authorize, playedBy);
      if (action.type === "videoQuality")
        return changeVideoQuality(action, authorize);
      if (isSettingsAction(action)) return handleSettingsCommand(action);
      if (isTransportAction(action))
        return handleTransportCommand(action, authorize, playedBy);
      if (action.type === "enqueueRadio" || action.type === "enqueueWeb")
        throw new Error(
          "Resolve this catalog item before adding it to the queue."
        );
    },
    observe(player: PlayerState) {
      if (!shouldObservePlayer(player)) return;
      const prepared = prepareObservedPlayer(player);
      const { requestedAudio, wasUnavailable, recovered, earlyEnd, ended } =
        prepared;
      if (maybeRecoverObserved(prepared.observed, earlyEnd, requestedAudio))
        return;
      settlePendingTransport(prepared.observed);
      const observed =
        prepared.observed.status === "error" && webRetried
          ? {
              ...prepared.observed,
              error: "The website stopped sending this. Try again.",
            }
          : prepared.observed;
      if (["error", "unavailable", "idle", "ended"].includes(observed.status))
        state.webRetry = null;
      const current = state.queue.find(
        (entry) => entry.id === state.currentEntryId
      );
      if ((observed.status === "error" || ended) && isRadio(current)) {
        options.observe?.(observed);
        failRadio(observed.error || "The station stopped sending.");
        return;
      }
      handleTerminalObservation(observed, wasUnavailable, ended);
      radioRetry.observe(observed);
      if (observed.status === "playing") state.radioRetry = null;
      const suppressClock =
        (isRadio(current) || current?.endless === true) &&
        ["playing", "paused"].includes(observed.status);
      commitObservedPlayer(observed, recovered, suppressClock);
      if (ended) maybeAdvanceAfterEnd(earlyEnd);
    },
  };
}
