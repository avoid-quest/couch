import { positionAt } from "@avoid.quest/media/sync";
import { SecureRandom } from "effect/crypto";
import { UnavailableError } from "./media-errors";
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
import type { HistorySelection, WatchingProfile } from "../shared/viewing";
import type { Store } from "./store";
import { createProgress, playbackMediaId, ViewingError } from "./progress";
import { createRadioRetry } from "./radio-retry";
import { playbackDefault } from "../shared/playback-default";
import { supportsCurrentVideoQuality } from "../shared/video-quality";
import type { WebMediaSource } from "./web-media";
import { QUEUE_FULL, STORAGE_ERROR, PLAY_CANCELED } from "./messages";
import { ALREADY_QUEUED } from "../shared/play-on";
import type { PlaybackContinuation } from "./continuation";
import { providerForUrl, type ProviderId } from "../shared/providers";
import * as Queue from "@avoid.quest/media/queue";
import type { AudioQueueError } from "@avoid.quest/media";
import { Result } from "effect";
import type { SoundRouteState } from "../shared/sound";
import { TOO_LATE, undoMs } from "../shared/undo";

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
    signal: AbortSignal,
  ) => MediaSource | Promise<MediaSource>;
  prepareRecoveredSource?: (
    media: WebMediaSource,
    playbackId: string,
    signal: AbortSignal,
  ) => Promise<MediaSource>;
  observe?: (player: PlayerState) => void;
  stopped?: (pendingPlaybackId: string | null) => void;
  // Settings and history belong to every Playback; Core's revision per domain lives in the hub.
  invalidate?: (...domains: Domain[]) => void;
  // The current item plays its last seconds, and this would follow it now. Told again with each report.
  comesNext?: (entry: QueueEntry) => void;
  // The same item, if it was made ready to play (prepared).
  takeNext?: (entry: QueueEntry) => { playbackId: string; media: MediaSource } | undefined;
  // The current item moved to a new transport (another quality, or another Device).
  moved?: (from: string | null, to: string) => void;
  // A played item is now current, before this Playback publishes or resolves it.
  entered?: () => void;
  now?: () => number;
  systemAudio?: boolean;
  prepareAudio?: (entry?: QueueEntry) => string;
  resolveContinuation?: (
    entry: QueueEntry,
    signal: AbortSignal,
  ) => PlaybackContinuation | null | Promise<PlaybackContinuation | null>;
};

// One Playback (#644 ticket 9): its queue, current item, position, pause state, speed and tracks.
// `store` is Core's store with this Playback's own saved queue (store.playback(id)).
export type PlaybackStore = Store & ReturnType<Store["playback"]>;
// The sources whose lists are series. The next song of an album, or video of a playlist, isn't an episode to continue.
const seriesSources: (ProviderId | undefined)[] = [
  "streamingcommunity",
  "movies123",
  "animesaturn",
  "animeunity",
  "raiplay",
];
const isEpisode = ({ source }: QueueEntry) =>
  seriesSources.includes(providerForUrl(source.replace(/^web:/, "")));
// Up next shows this many of the entries Autoplay will play with the state; the rest come in pages
// as people scroll, so a 500-item playlist loads in ten.
const AUTOPLAY_PREVIEW = 10;
const AUTOPLAY_PAGE = 50;
// A position this close to where the last anchor says it is needs no new one: well under a second on any
// timeline, and above the jitter of a once-a-second report.
const clockTolerance = 0.25;
// How long before an item ends the next one is resolved. Sites take up to a second and a half.
const aheadSeconds = 20;
const QUEUE_ERRORS: Record<AudioQueueError["code"], string> = {
  DUPLICATE_ENTRY: ALREADY_QUEUED,
  ENTRY_NOT_FOUND: "It's no longer in Up next.",
  QUEUE_FULL,
  UNDO_MISMATCH: "Up next changed meanwhile. Try again.",
};
const checked = <A>(change: Result.Result<A, AudioQueueError>): A =>
  Result.getOrThrowWith(change, ({ code }) => new Error(QUEUE_ERRORS[code]));
export function createSession(
  store: PlaybackStore,
  sendPlayer: (command: PlaybackCommand) => void,
  publish: (state: SessionState, clock?: PlaybackClock) => void,
  options: SessionOptions = {},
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
  // A Play still loading its list holds a reservation that Stop, Next, another Play or a profile reset ends; Autoplay
  // keeps it.
  let reservation = 0;
  let expiry: MediaSource["expiry"];
  // Subtitle files added while this item plays; they move with it.
  let addedSubtitles: ExternalSubtitle[] = [];
  let webRecovery: { paused: boolean } | null = null;
  let pendingPause: boolean | null = null;
  // The item is paused, and its page still loads it.
  let loadsPaused = false;
  // Play and Pause presses so far: a handover's captured play or pause holds only if none came since.
  let pauses = 0;
  let pendingSeek: { playbackId: string; position: number; from: number } | null = null;
  // changed: Up next moved since Stop, so Undo no longer applies, but the Playback is still held for other Undos.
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
  // The Playback whose load last reported an error, until it plays on (observe).
  let failedPlaybackId: string | null = null;
  let quiescing = false;
  let continuation = store.playbackContinuation();
  let continuationResolution: AbortController | null = null;
  // The later part of a list read in parts, while it loads (extendContinuation).
  let listPart: AbortController | null = null;
  let continuationManualSources: string[] = [];
  let awaitingContinuation: "ended" | { authorize: () => void; playedBy?: PlaybackActor } | false =
    false;
  const admitted = () => !quiescing;
  const assertAdmitted = () => {
    if (!admitted()) throw new ViewingError("Couch is closing.", 503);
  };
  const radioRetry = createRadioRetry(options.now);
  const activeProfile = store.activeProfile();
  // Couch always starts: a saved place that is gone, or an id saved twice, must not stop it.
  const savedPlace = store.queueCursorEntryId();
  const savedEntries = [...new Map(store.queue.map((entry) => [entry.id, entry])).values()];
  let queue: Queue.Queue<QueueEntry> = {
    ...Queue.emptyQueue,
    entries: savedEntries,
    currentIndex: savedEntries.findIndex((entry) => entry.id === savedPlace),
  };
  const state: SessionState = {
    queue: queue.entries,
    currentEntryId: null,
    presentationId: null,
    queueCursorEntryId: Queue.current(queue)?.id ?? null,
    activeProfile,
    preferences: store.playbackPreferences(activeProfile.id),
    autoplay: {
      enabled: store.playbackPreferences(activeProfile.id).profile.autoplay !== false,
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
  let reported = { position: NaN, at: 0 };
  const publishState = (observation = false, suppressClock = false) => {
    const { player, ...rest } = state;
    // Windows show their Devices' levels, so a player that tells its new volume is no news.
    const { position, duration, volume: _volume, ...details } = player;
    const playerDetails = JSON.stringify(details);
    // Session fields are replaced by their owners; reported track arrays can be
    // freshly allocated but equal. Never walk or serialize this Playback's queue.
    const clockOnly =
      observation &&
      published &&
      playerDetails === publishedPlayer &&
      Object.keys({ ...published, ...rest }).every(
        (key) => Reflect.get(published!, key) === Reflect.get(rest, key),
      );
    const at = (options.now ?? Date.now)(),
      rate = player.status === "playing" && !player.buffering ? (player.speed ?? 1) : 0;
    const clock = { playbackId: player.playbackId, position, duration, at, rate };
    // A position is as of when it was first reported: a later report or change can repeat it (a screen's
    // report repeats the sound's), so it's checked against the anchor at that time.
    if (position !== reported.position) reported = { position, at };
    // Clients move from the last anchor; it changes only when where it is or how it moves changes.
    const holds =
      !!publishedClock &&
      publishedClock.playbackId === player.playbackId &&
      rate === publishedClock.rate &&
      duration === publishedClock.duration &&
      Math.abs(
        position -
          publishedClock.position -
          ((Math.max(reported.at, publishedClock.at) - publishedClock.at) / 1000) * rate,
      ) < clockTolerance;
    if (clockOnly && (suppressClock || holds)) return;
    published = rest;
    publishedPlayer = playerDetails;
    if (!holds) publishedClock = clock;
    publish(state, clockOnly ? clock : undefined);
  };
  // Where it is by now: its player tells about once a second, and a load from there would repeat what was heard since.
  const positionNow = () => {
    const { buffering, duration, position, speed = 1, status } = state.player;
    if (status !== "playing" || buffering || !publishedClock) return position;
    // It can begin at the place it told while it loaded.
    const at = Math.max(reported.at, publishedClock.at),
      now = (options.now ?? Date.now)();
    // It missed several reports, or the system's clock was set.
    if (now - at > 3000) return position;
    return positionAt({ position, at, rate: speed, duration }, now);
  };
  const broadcast = (observation = false, suppressClock = false) => {
    const enabled = state.preferences?.profile.autoplay !== false;
    const upcoming = continuation?.entries.slice(0, AUTOPLAY_PREVIEW) ?? [];
    const pending = continuationResolution !== null;
    // Ids name continuation entries; equal ids keep the published object, so unchanged autoplay sends no snapshot.
    if (
      state.autoplay?.enabled !== enabled ||
      state.autoplay.upcoming.map((entry) => entry.id).join() !==
        upcoming.map((entry) => entry.id).join() ||
      state.autoplay.contextTitle !== (continuation?.title ?? null) ||
      state.autoplay.total !== (continuation?.entries.length ?? 0) ||
      (state.autoplay.pending === true) !== pending
    ) {
      state.autoplay = {
        enabled,
        contextTitle: continuation?.title ?? null,
        upcoming,
        total: continuation?.entries.length ?? 0,
        ...(pending ? { pending: true } : {}),
      };
    }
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
  const isRadio = (entry: QueueEntry | undefined) =>
    entry?.kind === "radio" || entry?.source.startsWith("radio:") === true;
  const invalidate = (...domains: Domain[]) => {
    if (admitted()) options.invalidate?.(...domains);
  };
  // The entry that Autoplay's list goes on after.
  let listEntryId: string | undefined;
  const progress = createProgress(
    store,
    () => {
      state.progressError = null;
      invalidate("progress");
    },
    options.now,
    // Something queued in between isn't of the list that goes on after it.
    (finished) =>
      isEpisode(finished) && finished.id === listEntryId ? continuation?.entries[0] : undefined,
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
  // Saved first: a failed save leaves Up next as it was.
  const saveQueue = (next: Queue.Queue<QueueEntry>, cancelRecovery = true) => {
    if (next === queue) return;
    store.saveQueue(next.entries, Queue.current(next)?.id);
    if (
      stopped &&
      (next.entries.length !== queue.entries.length ||
        next.entries.some((entry, i) => entry.id !== queue.entries[i]!.id))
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
    beforeCommit: () => void,
  ) => {
    let completingProgress = false;
    try {
      store.saveQueueCursor(entryId, () => {
        if (next.entries !== queue.entries) store.saveQueue(next.entries, entryId);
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
      throw new Error(state.queueError);
    }
    show(next);
    continuation = context;
  };
  // Once the list's loaded entries have all played, it still ends at `lastEntryId` until its part comes, though a
  // queued item may play meanwhile; Stop and a replacing Play cancel the part instead.
  const extendWith = (lastEntryId: string, entries: QueueEntry[]) => {
    if (!continuation) return false;
    if ((continuation.entries.at(-1)?.id ?? lastEntryId) !== lastEntryId) return false;
    const extended = { ...continuation, entries: [...continuation.entries, ...entries] };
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
  // Where Autoplay ends: its last entry, else the entry playing.
  const listEnd = (list: PlaybackContinuation | null, current: string | null) =>
    list ? (list.entries.at(-1)?.id ?? current) : undefined;
  // `keepPart`: a list part still loading carries on, since Autoplay still ends where it did.
  const cancelContinuation = (keepPart = false) => {
    if (keepPart && continuationResolution && continuationResolution === listPart) return;
    continuationResolution?.abort();
    continuationResolution = null;
    continuationManualSources = [];
    awaitingContinuation = false;
  };
  const resolveContinuation = (entry: QueueEntry) => {
    if (!options.resolveContinuation) return;
    const controller = new AbortController();
    const manualSources: string[] = [];
    continuationManualSources = manualSources;
    continuationResolution = controller;
    broadcast();
    void Promise.resolve()
      .then(() => {
        controller.signal.throwIfAborted();
        return options.resolveContinuation!(entry, controller.signal);
      })
      .then((context) => {
        if (!admitted() || controller.signal.aborted || continuationResolution !== controller)
          return;
        let consumed = 0;
        for (const source of manualSources)
          if (context?.entries[consumed]?.source === source) consumed++;
        const remaining =
          context && consumed ? { ...context, entries: context.entries.slice(consumed) } : context;
        store.savePlaybackContinuation(remaining);
        continuation = remaining;
        continuationResolution = null;
        const advance = awaitingContinuation;
        awaitingContinuation = false;
        broadcast();
        if (advance === "ended" && state.player.status === "ended") advanceNext();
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
          } catch {
            /* A revoked controller cannot stop playback. */
          }
        }
        broadcast();
        // Missing sequence metadata never interrupts the item the user chose.
      });
  };
  const enrichEntry = (entryId: string, source: string, metadata: Metadata, catalogue = false) => {
    assertAdmitted();
    const entry = state.queue.find((entry) => entry.id === entryId && entry.source === source);
    if (!entry) return;
    const { title, ...details } = metadata;
    if (details.collection && entry.collection) details.collection = entry.collection;
    const mediaId = playbackMediaId(entry);
    if (mediaId && (catalogue || details.subtitle || details.description || details.creator))
      persistProgress(() => {
        if (
          store.enrichHistorySource(mediaId, source, {
            ...(details.creator ? { creator: details.creator } : {}),
            ...(details.subtitle ? { subtitle: details.subtitle } : {}),
            ...(details.description ? { description: details.description } : {}),
            ...(details.thumbnail ? { thumbnail: details.thumbnail } : {}),
            ...(details.images ? { images: details.images } : {}),
            ...(catalogue && details.collection ? { collection: details.collection } : {}),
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
    saveQueue(Queue.update(queue, (entry) => (entry.id === entryId ? next : entry)));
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
    if (playbackId !== state.player.playbackId) throw new Error("This isn't playing anymore.");
  };
  // Keep the chosen speed until the renderer confirms it. A temporary 2× hold never becomes a reload or profile default.
  let rate: { playbackId: string; speed: number; holds: number } | undefined;
  const chosenPlayer = () =>
    rate && rate.playbackId === state.player.playbackId
      ? { ...state.player, speed: rate.speed }
      : state.player;
  let loaded: Extract<PlaybackCommand, { type: "load" }> | null = null;
  // Errors finish the active progress record; retry retains the original viewing owner and actor.
  let progressContext: { profileId: string; playedBy?: PlaybackActor } | undefined;
  // They belong to the item: another quality or a renewed link keeps them.
  const takeChapters = (chapters: MediaSource["chapters"]) => {
    if (!chapters || state.player.chapters?.length) return;
    if (typeof chapters === "function") {
      const { signal } = resolution!;
      void chapters(signal).then(
        (found) => {
          if (!found.length || !admitted() || signal.aborted) return;
          takeChapters(found);
          broadcast();
        },
        () => {}, // It plays without them.
      );
      return;
    }
    const entry = state.queue.find((item) => item.id === state.currentEntryId);
    const end = entry?.duration || state.player.duration || Infinity;
    state.player = { ...state.player, chapters: chapters.filter(({ startSec }) => startSec < end) };
  };
  // Prepared sources carry Core-only access and decoder metadata. Every load,
  // including recovery/handoff/reload, crosses the same renderer boundary.
  const onWire = (command: Extract<PlaybackCommand, { type: "load" }>) => {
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
    } = command as typeof command &
      MediaSource & { headers?: Record<string, string>; audioSelection?: AudioSelection };
    return { wire, mimeType };
  };
  // The player has the next item ready. Any command drops it.
  let isNextReady = false;
  const send = (command: PlaybackCommand) => {
    isNextReady = false;
    if (command.type === "load") {
      const { wire, mimeType } = onWire(command);
      command = wire;
      const entry = state.queue.find((item) => item.id === state.currentEntryId);
      if (entry?.endless || isRadio(entry) || command.radio)
        command = { ...command, mimeType, preferences: { ...command.preferences!, speed: 1 } };
      loaded = command;
    }
    try {
      sendPlayer(command);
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
        error instanceof Error ? error.message : "The device playing this disconnected.";
      state.player = {
        ...state.player,
        lasting: undefined,
        playbackId: null,
        status: "unavailable",
        nowPlaying: null,
        error: message,
      };
      broadcast();
      throw new Error(message);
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
    if (!expiry || Date.now() < expiry.at || activePlayIntent !== playIntent) return false;
    const recover = expiry.recover;
    expiry = undefined; // One replacement transport per explicit Play, including failed checks.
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
    state.player = { ...previous, playbackId, status: "loading", buffering: false, error: null };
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
        // As Play's: a source that said it can't play here won't play by trying again.
        lasting: error instanceof UnavailableError || undefined,
        status: "error",
        error:
          error instanceof Error ? error.message : "The website stopped sending this. Try again.",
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
            ? options.prepareRecoveredSource(fresh, playbackId, controller.signal)
            : fresh,
      )
      .then((fresh) => {
        if (!current()) return;
        if (!fresh)
          throw new Error(failure.error || "The website stopped sending this. Try again.");
        const {
          metadata: _metadata,
          expiry: _expiry,
          renewal: _renewal,
          headers: _headers,
          publicNetwork: _publicNetwork,
          videoQualities: _videoQualities,
          ...media
        } = fresh as MediaSource & { headers?: Record<string, string> };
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
            pendingSeek && [previous.playbackId, playbackId].includes(pendingSeek.playbackId)
              ? pendingSeek.position
              : previous.position,
          paused: recovery.paused,
          subtitles: withAdded(media.subtitles),
          ...carried(previous),
          preferences: {
            ...state.preferences!.profile,
            ...(previous.speed !== undefined ? { speed: previous.speed } : {}),
            ...state.preferences!.device,
          },
        });
        takeChapters(media.chapters);
        broadcast();
      })
      .catch(failed);
    return true;
  };
  const failRadio = (error: string, _authorize = () => {}, playedBy = state.playedBy) => {
    if (!admitted()) return false;
    const entry = state.queue.find((entry) => entry.id === state.currentEntryId);
    if (!isRadio(entry)) return false;
    resolution?.abort();
    qualityResolution?.abort();
    finishProgress();
    state.radioRetry =
      activePlayIntent === playIntent
        ? radioRetry.schedule(() => {
            if (!admitted()) return;
            try {
              play(entry!.id, 0, "retry", () => {}, playedBy);
            } catch {
              /* The attempt already published its failure. */
            }
          })
        : null;
    // Ignore all later player reports and controls for the failed load, including Stop's idle acknowledgement.
    state.player = {
      ...state.player,
      lasting: undefined,
      playbackId: SecureRandom.uuidV4Unsafe(),
      status: state.radioRetry?.retryAt != null ? "loading" : "error",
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
  // startAt: the second it plays from; without one, where people left it.
  const play = (
    entryId: string,
    startAt?: number,
    reason: "play" | "next" | "retry" | "undoStop" = "play",
    authorize = () => {},
    playedBy?: PlaybackActor,
    selectedEntryIds: string[] = [],
    proposedQueue = queue,
    context?: PlaybackContinuation | null,
    preserveContext = false,
  ) => {
    authorize();
    available();
    audioInterrupted = false;
    // Play now moves the chosen item or explicit album ahead of waiting entries.
    // Replaying history moves only that entry to the boundary, keeping older plays out of Up next.
    const playing = checked(Queue.playNow(proposedQueue, entryId, selectedEntryIds));
    const entry = Queue.current(playing)!;
    options.prepareAudio?.(entry);
    const endedAt = listEnd(continuation, state.currentEntryId);
    const isOfList = !preserveContext || (context !== undefined && context !== continuation);
    audioOnly = false;
    progress.finish(true, (save) =>
      saveQueueCursor(
        entry.id,
        playing,
        preserveContext && context === undefined ? continuation : (context ?? null),
        () => persistProgress(save, true),
      ),
    );
    if (isOfList) listEntryId = entry.id;
    awaitingContinuation = false;
    if (preserveContext && continuationResolution) continuationManualSources.push(entry.source);
    if (!preserveContext)
      cancelContinuation(endedAt !== undefined && listEnd(continuation, entry.id) === endedAt);
    if (reason === "retry") state.radioRetry = { ...state.radioRetry!, retryAt: null };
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
    const ready = reason === "next" ? options.takeNext?.(entry) : undefined;
    const playbackId = ready?.playbackId ?? SecureRandom.uuidV4Unsafe();
    subtitleWarning = null;
    audioSelection = undefined;
    pendingAudioSelection = false;
    addedSubtitles = [];
    const profileId = state.activeProfile.id;
    const preferences = { ...state.preferences!.profile };
    state.playedBy = undefined;
    state.currentEntryId = entry.id;
    const resume = reason === "undoStop" ? stopped?.player : undefined;
    forgetStop();
    const hadPlayback = state.player.status !== "idle";
    state.presentationId = reason === "play" || reason === "undoStop" ? playbackId : null;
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
    options.entered?.();
    broadcast();
    if (!preserveContext && context === undefined && reason !== "retry") resolveContinuation(entry);
    const failed = (error: unknown) => {
      if (!admitted() || state.player.playbackId !== playbackId) return;
      const message = error instanceof Error ? error.message : "Couch couldn't open this.";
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
        // The source said it can't play here (DRM, region, sign-in, removed, offline): trying again now won't help.
        lasting: error instanceof UnavailableError || undefined,
      };
      broadcast();
    };
    try {
      const source = ready?.media ??
        options.resolveSource?.(entry, playbackId, resolution.signal) ?? { source: entry.source };
      const load = ({
        audioOnly: sourceAudioOnly,
        metadata,
        radio,
        subtitleWarning: warning,
        expiry: sourceExpiry,
        videoQualities,
        ...media
      }: MediaSource) => {
        if (!admitted() || state.player.playbackId !== playbackId) return;
        audioOnly = sourceAudioOnly === true;
        state.videoQualities = videoQualities ?? null;
        authorize();
        subtitleWarning = warning ?? null;
        expiry = sourceExpiry;
        if (metadata || radio)
          enrichEntry(entry.id, entry.source, {
            ...metadata,
            ...(radio ? { kind: "radio", endless: true } : {}),
          });
        const currentEntry = state.queue.find((candidate) => candidate.id === entry.id)!;
        const mediaId = playbackMediaId(currentEntry);
        const position = startAt ?? (mediaId ? store.sharedProgress(mediaId)?.position : undefined);
        if (media.startPosition === undefined && position !== undefined && position > 0)
          media.startPosition = position;
        progressContext = {
          profileId: mediaId ? (store.progressOwner(mediaId) ?? profileId) : profileId,
          playedBy: playedBy ? { ...playedBy } : undefined,
        };
        progress.begin(
          currentEntry,
          playbackId,
          progressContext.profileId,
          progressContext.playedBy,
        );
        options.prepareAudio?.(currentEntry);
        send({
          type: "load",
          playbackId,
          ...media,
          ...(resume?.seekable ? { startPosition: resume.position } : {}),
          // Pause may have been pressed while it was resolved.
          ...((pendingPause ?? resume?.status === "paused") ? { paused: true } : {}),
          ...(isRadio(currentEntry) ? { radio: true } : {}),
          preferences: { ...preferences, ...state.preferences!.device },
        });
        // Another page may open before this one tells where it is.
        state.player = { ...state.player, position: loaded?.startPosition ?? 0 };
        takeChapters(media.chapters);
        state.playedBy = playedBy ? { ...playedBy } : undefined;
        broadcast();
      };
      if (source instanceof Promise) {
        if (hadPlayback) send({ type: "stop" });
        void source.then(load).catch(failed);
      } else load(source);
    } catch (error) {
      failed(error);
      throw error;
    }
  };
  // What moves with the current item: its selected tracks and subtitle delay (#644 ticket 9).
  const carried = (player: PlayerState) => {
    const audio = player.tracks?.filter((track) => track.kind === "audio") ?? [];
    const subtitles = player.tracks?.filter((track) => track.kind === "subtitle") ?? [];
    return {
      ...(audioSelection
        ? { audioTrack: audioSelection.index }
        : audio.length > 1
          ? { audioTrack: audio.find((track) => track.selected)?.index ?? 0 }
          : {}),
      ...(subtitles.length
        ? { subtitleTrack: subtitles.find((track) => track.selected)?.index ?? -1 }
        : {}),
      ...(player.subtitleDelay ? { subtitleDelay: player.subtitleDelay } : {}),
    };
  };
  const withAdded = (subtitles: ExternalSubtitle[] = []) => [
    ...subtitles,
    ...addedSubtitles.filter((file) => !subtitles.some((item) => item.source === file.source)),
  ];
  // Opens the current item again where it is, for another quality or on the Device it was sent to.
  // The old stream plays until the new one is resolved; Stop, Next or another change cancels it.
  // A stall mid-watch reports "loading" with buffering set (renderer.ts, mpv.ts): the item has started.
  const started = () =>
    ["playing", "paused"].includes(state.player.status) ||
    (state.player.status === "loading" && state.player.buffering === true);
  const reopen = async (
    entry: QueueEntry,
    authorize: () => void,
    switchOver: (fresh: MediaSource) => void,
  ) => {
    qualityResolution?.abort();
    const controller = (qualityResolution = new AbortController());
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]);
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
      const fresh = await options.resolveSource!(entry, playbackId, signal);
      if (!current()) throw new Error("What plays changed meanwhile. Try again.");
      authorize();
      options.prepareAudio?.(entry);
      switchOver(fresh);
      const previous = chosenPlayer();
      const paused = pendingPause ?? previous.status === "paused";
      const position =
        pendingSeek?.playbackId === previous.playbackId ? pendingSeek.position : positionNow();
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
        state.queue.find((item) => item.id === entry.id),
      );
      options.moved?.(previous.playbackId, playbackId);
      send({
        type: "load",
        playbackId,
        ...media,
        subtitles: withAdded(media.subtitles),
        paused,
        ...carried(previous),
        ...(entry.endless || fresh.metadata?.endless ? {} : { startPosition: position }),
        ...(isRadio(entry) ? { radio: true } : {}),
        preferences: {
          ...state.preferences!.profile,
          ...(previous.speed === undefined ? {} : { speed: previous.speed }),
          ...state.preferences!.device,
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
    authorize: () => void,
  ) => {
    currentPlayback(action.playbackId);
    const entry = state.queue.find((entry) => entry.id === state.currentEntryId);
    if (audioOnly || !supportsCurrentVideoQuality(entry, state.player) || !options.resolveSource)
      throw new Error("This has only one quality.");
    await reopen({ ...entry!, quality: action.quality }, authorize, (fresh) => {
      if (fresh.audioOnly || fresh.radio) throw new Error("This has only one quality.");
      saveQueue(
        Queue.update(queue, (item) =>
          item.id === entry!.id ? { ...item, quality: action.quality } : item,
        ),
      );
    });
  };
  const stop = () => {
    forgetStop();
    // Before Autoplay's list goes: it names the episode after a finished one.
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
  // Up next with what Autoplay plays after it, while Autoplay is on.
  const withAutoplay = () => ({
    ...queue,
    autoplay:
      state.preferences?.profile.autoplay !== false ? (continuation ?? undefined) : undefined,
  });
  const upNext = () => {
    const after = Queue.next(withAutoplay());
    return after ? Queue.current(after) : undefined;
  };
  const advanceNext = (authorize = () => {}, playedBy?: PlaybackActor) => {
    const after = Queue.next(withAutoplay());
    if (!after) return false;
    const { autoplay, ...following } = after;
    const entry = Queue.current(following)!;
    const manual = Queue.upNext(queue)[0] === entry;
    play(
      entry.id,
      undefined,
      "next",
      authorize,
      playedBy,
      [],
      following,
      manual ? afterManualEntry(entry) : { ...continuation!, entries: autoplay!.entries },
      manual,
    );
    return true;
  };
  const next = (authorize = () => {}, playedBy?: PlaybackActor) => {
    reservation++;
    if (!advanceNext(authorize, playedBy)) {
      if (continuationResolution && state.preferences?.profile.autoplay !== false)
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
      authorize = () => {},
      playedBy,
      continuation: context,
    }: {
      intent?: number;
      startAt?: number;
      authorize?: () => void;
      playedBy?: PlaybackActor;
      continuation?: PlaybackContinuation | null;
    } = {},
  ) => {
    assertAdmitted();
    authorize();
    if (intent !== undefined) assertCurrentPlay(intent);
    if (!entries.length) throw new Error("This list is empty.");
    const added = entries.map((entry) => ({
      ...entry,
      addedBy: playedBy ? { ...playedBy } : entry.addedBy,
    }));
    play(
      added[0]!.id,
      startAt,
      "play",
      authorize,
      playedBy,
      added.map((entry) => entry.id),
      checked(Queue.add(queue, added)),
      context,
    );
    return added;
  };

  return {
    /** What Up next shows: what played, plays and waits, and what Autoplay goes on with. */
    evening: () => [
      ...state.queue,
      ...(state.autoplay?.enabled ? (continuation?.entries ?? []) : []),
    ],
    // A page of the whole list Autoplay will play, from `offset`.
    autoplayPage(offset: number) {
      const entries = continuation?.entries ?? [];
      return { entries: entries.slice(offset, offset + AUTOPLAY_PAGE), total: entries.length };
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
      state.preferences = { ...state.preferences!, device: { audioDelay: delay } };
      if (state.player.playbackId && ["loading", "playing", "paused"].includes(state.player.status))
        send({ type: "audioDelay", playbackId: state.player.playbackId, delay });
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
        state.player = { ...state.player, status: "paused", buffering: false, error };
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
    // A screen joining a Playback that had only sound names the picture's choices, for the
    // load it was prepared for. Sound only leaves the current choice without a name.
    pictureQualities(playbackId: string, labels: MediaSource["videoQualities"]) {
      const quality = state.queue.find((item) => item.id === state.currentEntryId)?.quality;
      const current = !quality || quality === "auto" ? "1080p" : quality;
      if (!labels || state.player.playbackId !== playbackId || state.videoQualities?.[current])
        return false;
      state.videoQualities = labels;
      return true;
    },
    // The newest tab of an output Device took over, or an output came back online: the current
    // item loads there where it is (#644 Tabs, Offline).
    // held: the pause it had before this Device's tab reported, unless a Play or Pause came since, and where its sound
    // stopped for this load.
    reload(
      media?: Pick<
        MediaSource,
        "source" | "mimeType" | "audioSource" | "hls" | "mpegts" | "mpv" | "videoQualities"
      >,
      retry = false,
      held?: { paused: boolean; pauses: number; position: number },
    ) {
      const { playbackId, status } = state.player;
      const speed = rate?.playbackId === playbackId && rate.holds ? 2 : chosenPlayer().speed;
      if (
        !loaded ||
        loaded.playbackId !== playbackId ||
        (!["loading", "playing", "paused"].includes(status) && !(retry && status === "error"))
      )
        return;
      const entry = state.queue.find((entry) => entry.id === state.currentEntryId);
      const live = loaded.radio || entry?.endless;
      if (retry && status === "error" && entry && progressContext) {
        progress.begin(
          entry,
          loaded.playbackId,
          progressContext.profileId,
          progressContext.playedBy,
        );
        state.playedBy = progressContext.playedBy ? { ...progressContext.playedBy } : undefined;
      }
      // A fresh preparation names its own choices: picture restored after sound only has sizes again.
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
          : {
              startPosition:
                held && pendingSeek?.playbackId === playbackId
                  ? pendingSeek.position
                  : (held?.position ?? positionNow()),
            }),
        paused: pendingPause ?? (held?.pauses === pauses ? held.paused : status === "paused"),
        subtitles: withAdded(command.subtitles),
        ...carried(state.player),
        ...(speed ? { preferences: { ...command.preferences!, speed } } : {}),
      });
    },
    // No output is online: the Playback pauses where it is and waits (#644 Offline). The wait
    // supersedes a Play its output never confirmed; only a later Play resumes it.
    // brokeOff: its last word was an error of its own leaving, not of the item.
    wait(message: string, brokeOff = false) {
      const { status } = state.player;
      if (!["loading", "playing", "paused"].includes(status) && !(brokeOff && status === "error"))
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
    // Solo (#644 ticket 9): `switchOver` hands the outputs to another Device, and the current
    // item continues there where it was, with its pause state, speed, tracks and delays.
    async move(switchOver: () => void, authorize = () => {}) {
      assertAdmitted();
      const entry = state.queue.find((item) => item.id === state.currentEntryId);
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
    // The watching profile and its preferences are shared by every Playback.
    viewing(profile: WatchingProfile, preferences: SessionState["preferences"], reset = false) {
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
    // A rename reaches every place that shows a Device's name.
    renamed() {
      const renamed = (actor: PlaybackActor) => {
        const name = store.device(actor.deviceId)?.name;
        return name && name !== actor.name ? { ...actor, name } : actor;
      };
      if (state.playedBy) state.playedBy = renamed(state.playedBy);
      if (progressContext?.playedBy) progressContext.playedBy = renamed(progressContext.playedBy);
      if (state.queue.some((entry) => entry.addedBy && renamed(entry.addedBy) !== entry.addedBy)) {
        show(
          Queue.update(queue, (entry) =>
            entry.addedBy ? { ...entry, addedBy: renamed(entry.addedBy) } : entry,
          ),
        );
        try {
          store.saveQueue(state.queue, state.queueCursorEntryId);
        } catch {
          /* The saved queue keeps the old name until its next save. */
        }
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
      target?: string,
    ) {
      const activity = (state.activity = {
        id: SecureRandom.uuidV4Unsafe(),
        actor,
        text,
        kind,
        ...(target ? { target } : {}),
      });
      broadcast();
      // The hub sends state on its next turn, so the activity stays until then: cleared at once, it never left.
      setImmediate(() => {
        if (state.activity === activity) state.activity = undefined;
      });
    },
    // Ephemeral inputs disappear from Up next when capture ends, including removed-entry Undo.
    endSource(sourceId: string) {
      let changed = false;
      for (const [token, { removed, timer }] of removedEntries)
        if (removed.entries.some(({ entry }) => entry.liveSourceId === sourceId)) {
          clearTimeout(timer);
          removedEntries.delete(token);
          if (state.queueRemoval?.token === token) state.queueRemoval = undefined;
          changed = true;
        }
      const ended = state.queue.filter((entry) => entry.liveSourceId === sourceId);
      if (!ended.length) {
        if (changed) broadcast();
        return;
      }
      const current =
        state.queue.find((entry) => entry.id === state.currentEntryId)?.liveSourceId === sourceId;
      saveQueue(
        checked(
          Queue.remove(
            queue,
            ended.map((entry) => entry.id),
          ),
        ).queue,
        current,
      );
      if (current) stop();
      else broadcast();
    },
    holdSpeed(playbackId: string) {
      currentPlayback(playbackId);
      const entry = state.queue.find((item) => item.id === state.currentEntryId);
      const speed = chosenPlayer().speed ?? 1;
      if (!entry || entry.endless || isRadio(entry) || !state.player.seekable || speed >= 2) return;
      if (!started() || state.player.status === "paused") return;
      const hold = rate?.playbackId === playbackId ? rate : { playbackId, speed, holds: 0 };
      rate = hold;
      if (hold.holds++ === 0) send({ type: "speed", playbackId, speed: 2 });
      return {
        playbackId,
        release() {
          hold.holds--;
          if (rate !== hold || hold.holds || !admitted() || state.player.playbackId !== playbackId)
            return;
          send({ type: "speed", playbackId, speed: hold.speed });
        },
      };
    },
    // A group can still be reporting the state from before its last command.
    get pendingTransport() {
      const { playbackId } = state.player;
      return (
        pendingPause !== null ||
        rate?.playbackId === playbackId ||
        pendingSeek?.playbackId === playbackId
      );
    },
    // Its page hasn't confirmed the last Pause or Play yet, or there is none that could.
    get isPaused() {
      return pendingPause ?? state.player.status === "paused";
    },
    get pauses() {
      return pauses;
    },
    get position() {
      return positionNow();
    },
    /** What follows by itself once the current item ends. */
    get upNext() {
      return upNext();
    },
    get stoppedId() {
      return stopped?.player.playbackId;
    },
    canRestore: (token: string) => removedEntries.has(token),
    /** Something taken out of Up next can still be put back. */
    get holdsRemoval() {
      return removedEntries.size > 0;
    },
    get state() {
      return structuredClone(state);
    },
    // The anchor clients move on from: where the Playback was at Core's time `at`.
    get clock() {
      return publishedClock;
    },
    enrichEntry,
    // What comes next can be played: its player gets it ready.
    prepared(playbackId: string, media: MediaSource) {
      const preferences = { ...state.preferences!.profile, ...state.preferences!.device };
      sendPlayer({
        type: "next",
        load: onWire({ type: "load", playbackId, ...media, preferences }).wire,
      });
      isNextReady = true;
    },
    loadQueue(
      entries: QueueEntry[],
      mode: "append" | "replace" | "play",
      authorize = () => {},
      playedBy?: PlaybackActor,
      placement?: "next",
      contextTitle = "Playlist",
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
        try {
          playNewEntries(added.slice(0, 1), {
            startAt: 0,
            authorize,
            playedBy,
            continuation: { title: contextTitle, entries: added.slice(1) },
          });
        } catch (error) {
          if (state.currentEntryId === added[0]!.id && !state.radioRetry) stop();
          throw error;
        }
      } else {
        if (mode === "replace") persistProgress(progress.checkpoint, true);
        saveQueue(
          checked(
            mode === "append" ? Queue.add(queue, added, placement) : Queue.createQueue(added),
          ),
        );
        if (mode === "replace") stop();
        else broadcast();
      }
      return added;
    },
    addSubtitle(
      playbackId: string,
      subtitle: { source: string; title: string; language?: string },
    ) {
      currentPlayback(playbackId);
      if (!["playing", "paused"].includes(state.player.status))
        throw new Error("Wait until it plays, then add subtitles.");
      addedSubtitles = [...addedSubtitles, subtitle];
      send({ type: "addSubtitle", playbackId, ...subtitle });
    },
    playNewEntries,
    // A list read in parts adds its later part to the Autoplay its first part started, while that Autoplay still
    // ends where the first part did (`lastEntryId`). Until the part comes, Autoplay waits for it at its end, as it
    // waits for any continuation still resolving; Stop, another Play or a failed part ends the wait.
    async extendContinuation(lastEntryId: string, later: Promise<QueueEntry[]>) {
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
      authorize = () => {},
      playedBy?: PlaybackActor,
      selectedEntryIds: string[] = [],
    ) {
      assertCurrentPlay(intent);
      play(entryId, startAt, "play", authorize, playedBy, selectedEntryIds);
    },
    playHistory(
      mediaId: string,
      startAt?: number,
      authorize = () => {},
      playedBy?: PlaybackActor,
      selection?: HistorySelection,
    ) {
      authorize();
      available();
      if (!store.sharedProgress(mediaId)) throw new ViewingError("It's no longer in Played.", 404);
      const place = Queue.current(queue);
      const atPlace = !!place && playbackMediaId(place) === mediaId;
      const existing = atPlace
        ? place
        : state.queue.find((entry) => playbackMediaId(entry) === mediaId);
      const saved = existing ?? store.historySource(mediaId);
      if (!saved || playbackMediaId(saved) !== mediaId)
        throw new ViewingError("Couch doesn't know this anymore. Search for it again.", 409);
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
                    ...(selection.quality ? { quality: selection.quality } : {}),
                  }
                : {}),
            };
      // Where the list is, Autoplay goes on with what it had left.
      if (existing && !selection)
        play(
          entry.id,
          startAt,
          "play",
          authorize,
          playedBy,
          [],
          queue,
          (atPlace && continuation) || undefined,
        );
      else playNewEntries([entry], { startAt, authorize, playedBy });
    },
    close() {
      if (!quiescing) end(false);
    },
    invalidate,
    command(action: Action, authorize = () => {}, playedBy?: PlaybackActor) {
      assertAdmitted();
      authorize();
      switch (action.type) {
        case "enqueue":
          if (action.playNow) available();
          const entry = {
            ...action.entry,
            title: action.entry.title.trim(),
            addedBy: playedBy ? { ...playedBy } : undefined,
          };
          if (action.playNow) playNewEntries([entry], { startAt: 0, authorize, playedBy });
          else {
            saveQueue(checked(Queue.add(queue, [entry], action.placement)));
            broadcast();
          }
          break;
        case "remove": {
          const { queue: rest, removed } = checked(Queue.remove(queue, [action.entryId]));
          saveQueue(rest);
          offerUndo(action.entryId, removed);
          if (state.currentEntryId === action.entryId) stop();
          else broadcast();
          break;
        }
        case "clearUpNext": {
          const waiting = Queue.upNext(queue).map((entry) => entry.id);
          if (!waiting.length) break;
          const { queue: rest, removed } = checked(Queue.remove(queue, waiting));
          saveQueue(rest);
          offerUndo(waiting[0]!, removed);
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
            .map((entry) => entry.id)
            .filter((id) => taken.has(id));
          if (!waiting.length) throw new Error(TOO_LATE);
          saveQueue(checked(Queue.remove(queue, waiting)).queue);
          broadcast();
          break;
        }
        case "move": {
          const moved = Queue.move(queue, action.entryId, action.beforeEntryId);
          if (Result.isFailure(moved)) throw new Error("Up next changed. Try the move again.");
          saveQueue(moved.success);
          broadcast();
          break;
        }
        case "videoQuality":
          return changeVideoQuality(action, authorize);
        case "play": {
          // Autoplay's picks are playable before they join the queue. Manual entries keep waiting,
          // and the collection goes on after the chosen pick, without resolving it again.
          const { autoplay, ...playing } = checked(Queue.playNow(withAutoplay(), action.entryId));
          const picked = !queue.entries.some((entry) => entry.id === action.entryId);
          play(
            action.entryId,
            action.fromStart ? 0 : undefined,
            "play",
            authorize,
            playedBy,
            [],
            playing,
            picked ? { ...continuation!, entries: autoplay!.entries } : undefined,
          );
          break;
        }
        case "preferences":
        case "savePlaybackDefault": {
          if (action.profileId !== state.activeProfile.id)
            throw new Error("Something changed meanwhile. Try again.");
          if (action.type === "savePlaybackDefault") currentPlayback(action.playbackId);
          const patch =
            action.type === "preferences"
              ? action.preferences
              : playbackDefault(chosenPlayer(), action.setting);
          if (!patch) throw new Error("Can't save this as a default.");
          const profile = { ...state.preferences!.profile, ...patch };
          store.saveProfilePreferences(action.profileId, profile);
          state.preferences = { ...state.preferences!, profile };
          broadcast();
          break;
        }
        case "audioDelay":
          currentPlayback(action.playbackId);
          store.saveAudioDelay(action.delay);
          state.preferences = { ...state.preferences!, device: { audioDelay: action.delay } };
          broadcast();
          send(action);
          break;
        case "pause":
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
          if (webRecovery) webRecovery.paused = action.paused;
          else {
            // From now on it only loads. Its page doesn't say so again.
            if (!action.paused && loadsPaused && state.player.status === "paused") {
              state.player = { ...state.player, status: "loading" };
              broadcast();
            }
            send(action);
          }
          break;
        case "speed":
          currentPlayback(action.playbackId);
          rate = { playbackId: action.playbackId, speed: action.speed, holds: 0 };
          send(action);
          break;
        case "subtitleDelay":
          currentPlayback(action.playbackId);
          send(action);
          break;
        case "track":
          currentPlayback(action.playbackId);
          if (
            !(action.kind === "subtitle" && action.index === -1) &&
            !state.player.tracks?.some(
              (track) => track.kind === action.kind && track.index === action.index,
            )
          )
            throw new Error("This doesn't have that audio or subtitle.");
          send(action);
          if (action.kind === "audio") {
            const track = state.player.tracks!.find(
              (track) => track.kind === "audio" && track.index === action.index,
            )!;
            audioSelection = { index: track.index, language: track.language, label: track.label };
            pendingAudioSelection = true;
          }
          break;
        case "seek":
          currentPlayback(action.playbackId);
          if (!state.player.seekable) throw new Error("You can't skip in this one.");
          // Controllers can repeat a key before the player reports the previous seek.
          const from =
            pendingSeek?.playbackId === action.playbackId
              ? pendingSeek.position
              : state.player.position;
          const position = Math.max(
            0,
            Math.min(
              action.position + (action.relative ? from : 0),
              state.player.duration ?? Infinity,
            ),
          );
          send({ type: "seek", playbackId: action.playbackId, position });
          // Returning to the observed position is a real move only if another seek is pending.
          pendingSeek =
            position !== state.player.position || pendingSeek?.playbackId === action.playbackId
              ? { playbackId: action.playbackId, position, from: state.player.position }
              : null;
          progress.seek(position);
          break;
        case "mute":
          throw new Error("Mute isn't available on this Couch.");
        case "next":
          currentPlayback(action.playbackId);
          next(authorize, playedBy);
          break;
        case "stop": {
          if (action.playbackId !== undefined) currentPlayback(action.playbackId);
          const { currentEntryId } = state;
          const player = chosenPlayer();
          stop();
          if (currentEntryId && player.playbackId) {
            // Keep the Playback past Stop so its Undo can reach it.
            const timer = setTimeout(() => {
              stopped = undefined;
              broadcast();
            }, undoMs).unref();
            stopped = { entryId: currentEntryId, player, timer };
          }
          break;
        }
        case "undoStop": {
          if (!stopped || stopped.changed || stopped.player.playbackId !== action.stoppedId)
            throw new Error(TOO_LATE);
          play(stopped.entryId, undefined, "undoStop", authorize, playedBy);
          break;
        }
        case "enqueueRadio":
        case "enqueueWeb":
          throw new Error("Resolve this catalog item before adding it to the queue.");
      }
    },
    observe(player: PlayerState) {
      if (!admitted()) return;
      // A device doesn't know the chapters: they come from the site.
      if (player.playbackId === state.player.playbackId)
        player = { ...player, chapters: state.player.chapters };
      // Native Stop can acknowledge the retired source while another source is still resolving.
      if (player.status === "idle" && player.playbackId === null)
        options.stopped?.(
          ["loading", "playing", "paused"].includes(state.player.status)
            ? state.player.playbackId
            : null,
        );
      if (player.status === "unavailable") audioInterrupted = false;
      if (audioInterrupted) {
        if (player.playbackId === state.player.playbackId && player.status === "paused") {
          const paused = { ...player, volume: state.player.volume };
          state.player = { ...paused, error: state.player.error };
          publishState(true);
          persistProgress(() => progress.observe(paused));
          options.observe?.(paused);
        }
        return;
      }
      if (player.status !== "unavailable" && player.playbackId !== state.player.playbackId) return;
      // A page loads until it knows its media, also an item that is paused. Until somebody asks for Play that is still
      // paused, where it was.
      loadsPaused =
        player.status === "loading" &&
        !player.buffering &&
        state.player.status === "paused" &&
        pendingPause !== false;
      if (loadsPaused) player = { ...state.player, error: null };
      if (
        rate &&
        (rate.playbackId !== player.playbackId || (!rate.holds && rate.speed === player.speed))
      )
        rate = undefined;
      const requestedAudio = pendingAudioSelection ? audioSelection : null;
      const audio = player.tracks?.filter((track) => track.kind === "audio") ?? [],
        selected = audio.find((track) => track.selected);
      // Reports already in flight may still select the old track. Only a
      // matching identity confirms the command; a failed player releases it.
      if (
        ["error", "unavailable", "idle", "ended"].includes(player.status) ||
        (selected &&
          audioSelection &&
          (audioSelection.language || audioSelection.label !== "Audio"
            ? selected.language === audioSelection.language &&
              selected.label === audioSelection.label
            : selected.index === audioSelection.index))
      )
        pendingAudioSelection = false;
      // Generic audio0 does not establish a rendition's identity.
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
      const wasUnavailable = state.player.status === "unavailable";
      // A load that plays on after its error (a direct source refused, then relayed through Core), loading again or not,
      // is the same item.
      const recovered =
        ["playing", "paused"].includes(player.status) &&
        player.playbackId !== null &&
        player.playbackId === failedPlaybackId;
      if (player.status === "error") failedPlaybackId = player.playbackId;
      else if (recovered) failedPlaybackId = null;
      // A player can report EOF after an interrupted HTTP range response. An early
      // VOD end only starts the same private expiry confirmation, never a blind retry.
      const earlyEnd =
        player.status === "ended" &&
        player.duration !== null &&
        player.position + 2 < player.duration;
      if (earlyEnd && webRetried) player = { ...player, status: "error" };
      const ended = player.status === "ended" && state.player.status !== "ended";
      if ((player.status === "error" || earlyEnd) && recoverWeb(player)) {
        if (requestedAudio) {
          audioSelection = requestedAudio;
          pendingAudioSelection = true;
        }
        return;
      }
      if (["playing", "paused"].includes(player.status)) {
        if (
          pendingSeek?.playbackId === player.playbackId &&
          Math.abs(player.position - pendingSeek.position) <= 2 &&
          (pendingSeek.position < pendingSeek.from
            ? player.position < pendingSeek.from
            : pendingSeek.position > pendingSeek.from
              ? player.position > pendingSeek.from
              : player.position !== pendingSeek.from)
        )
          pendingSeek = null;
        if (pendingPause === (player.status === "paused")) pendingPause = null;
        state.webRetry = null;
      }
      if (player.status === "error" && webRetried)
        player = {
          ...player,
          error: "The website stopped sending this. Try again.",
        };
      if (["error", "unavailable", "idle", "ended"].includes(player.status)) state.webRetry = null;
      if (
        (player.status === "error" || ended) &&
        isRadio(state.queue.find((entry) => entry.id === state.currentEntryId))
      ) {
        options.observe?.(player);
        failRadio(player.error || "The station stopped sending.");
        return;
      }
      if ((player.status === "unavailable" && !wasUnavailable) || ended) {
        playIntent++;
        qualityResolution?.abort();
      }
      if (player.status === "unavailable") cancelContinuation();
      if (player.status === "unavailable") {
        cancelRadioRetry();
        resolution?.abort();
        qualityResolution?.abort();
      }
      if (["unavailable", "error", "idle"].includes(player.status)) {
        state.playedBy = undefined;
        if (player.broken)
          persistProgress(() => progress.stepBack(loaded?.startPosition ?? 0, player.duration));
        finishProgress();
      }
      radioRetry.observe(player);
      if (player.status === "playing") state.radioRetry = null;
      const current = state.queue.find((entry) => entry.id === state.currentEntryId);
      // A live stream's duration grows with every playlist reload. Suppress its
      // clock publications, but still publish any other Session change.
      const suppressClock =
        (isRadio(current) || current?.endless === true) &&
        ["playing", "paused"].includes(player.status);
      state.player = {
        ...player,
        broken: undefined, // Only for the place, above.
        ...(options.systemAudio
          ? { volume: state.systemAudio?.volume ?? state.player.volume }
          : {}),
        ...(["unavailable", "error", "idle", "ended"].includes(player.status)
          ? { nowPlaying: null }
          : {}),
        ...(subtitleWarning ? { subtitleError: player.subtitleError || subtitleWarning } : {}),
      };
      // Its error ended the item's progress, so it keeps its place again from here, as a retried reload does.
      const resumed = state.queue.find((entry) => entry.id === state.currentEntryId);
      if (recovered && !progress.mediaId && progressContext && resumed && player.playbackId) {
        progress.begin(
          resumed,
          player.playbackId,
          progressContext.profileId,
          progressContext.playedBy,
        );
        state.playedBy = progressContext.playedBy ? { ...progressContext.playedBy } : undefined;
      }
      try {
        progress.observe(player);
      } catch {
        state.progressError = STORAGE_ERROR("your progress");
      }
      options.observe?.(state.player);
      const left = suppressClock ? Infinity : (player.duration ?? Infinity) - player.position,
        entry = player.status === "playing" && left < aheadSeconds && upNext();
      if (entry) options.comesNext?.(entry);
      broadcast(true, suppressClock);
      if (ended) {
        const manual =
          state.queue[state.queue.findIndex((entry) => entry.id === state.currentEntryId) + 1];
        try {
          // A list whose items all break off isn't run through: only one that is ready goes on by itself.
          if (manual || !earlyEnd || isNextReady) {
            if (
              !advanceNext() &&
              continuationResolution &&
              state.preferences?.profile.autoplay !== false
            )
              awaitingContinuation = "ended";
          }
        } catch {
          /* Keep the ended item visible if its progress cannot be saved. */
        }
      }
    },
  };
}
