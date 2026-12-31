import {
  RemoteMediaAdapter,
  type RemoteMediaActions,
  type RemoteMediaClock,
  type RemoteMediaSource,
} from "@avoid.quest/media/video";
import type { Action, MediaTrack, PlaybackClock, PlayerState } from "../../shared/protocol";
import { coreNow } from "../core-clock";
import type { LocalMedia } from "./buffered";

/** What Couch knows about the Playback this window controls, as the player's controls read it. */
export type CouchMediaSource = {
  playbackId: string | null;
  entryId: string | null;
  status: PlayerState["status"];
  buffering: boolean;
  /** An error, or a radio waiting to retry: Play tries it again. */
  failed: boolean;
  /** Core's position anchor. */
  clock: PlaybackClock;
  /** The item's own length, until Core's clock has one. */
  length: number | null;
  seekable: boolean;
  endless: boolean;
  speed: number;
  /** 0–100, as Core reports it. */
  volume: number;
  muted: boolean;
  subtitles: MediaTrack[];
  /** Where this device's own element has loaded to (buffered.ts). */
  loaded: number | null;
  /** This device's own element, when it plays this Playback: its time beats the anchor's. */
  local: LocalMedia | null;
};

type Run = (action: Action) => Promise<boolean>;

// Longer than a held key's repeat, and than a remote pressed as fast as one can.
const SEEK_KEYS_MS = 400;

// The adapter tells a new anchor by identity, so each of Core's clocks maps to one object.
const clocks = new WeakMap<PlaybackClock, RemoteMediaClock>();
const remoteClock = (clock: PlaybackClock) => {
  let mapped = clocks.get(clock);
  if (!mapped) clocks.set(clock, (mapped = { ...clock, id: clock.playbackId }));
  return mapped;
};

const remoteSource = (source: CouchMediaSource): RemoteMediaSource => ({
  id: source.playbackId,
  // An error reads as a stopped item; `failed` makes Play try it again.
  status: source.status === "error" ? "paused" : source.status,
  buffering: source.buffering,
  failed: source.failed,
  clock: remoteClock(source.clock),
  length: source.length,
  seekable: source.seekable,
  endless: source.endless,
  rate: source.speed,
  volume: source.volume / 100,
  muted: source.muted,
  subtitles: source.subtitles.filter((track) => track.kind === "subtitle"),
  loaded: source.loaded,
  local: source.local,
});

// Each intent is the command Couch's controls always sent to Core.
const coreActions = (source: CouchMediaSource, run: Run): RemoteMediaActions => ({
  play: ({ restart, fromStart }, playbackId) =>
    restart && source.entryId
      ? run({ type: "play", entryId: source.entryId, fromStart })
      : run({ type: "pause", playbackId, paused: false }),
  pause: (playbackId) => run({ type: "pause", playbackId, paused: true }),
  seek: (position, playbackId) => run({ type: "seek", playbackId, position }),
  setRate: (speed, playbackId) => run({ type: "speed", playbackId, speed }),
  setVolume: (volume) => run({ type: "volume", volume: Math.round(volume * 100) }),
  setMuted: (muted) => run({ type: "mute", muted }),
  selectSubtitle: (index, playbackId) =>
    run({ type: "track", playbackId, kind: "subtitle", index }),
});

/**
 * The media Video.js's controls drive, on every device. Each action sends its intent to Core, which tells whatever
 * plays; state comes from this device's own element when it plays the Playback, else from Core's anchor.
 */
export class CouchMedia extends RemoteMediaAdapter {
  #source: CouchMediaSource;
  #run: Run;
  #seekKeys: ReturnType<typeof setTimeout> | undefined;

  constructor(source: CouchMediaSource, run: Run) {
    super(remoteSource(source), coreActions(source, run), {
      now: coreNow,
      subtitleIdPrefix: "couch-subtitle-",
    });
    this.#source = source;
    this.#run = run;
  }

  /** Called on every render with what Core and this device now say. */
  sync(source: CouchMediaSource, run: Run) {
    this.#source = source;
    this.#run = run;
    this.update(remoteSource(source), coreActions(source, run));
  }

  /**
   * Say it before each seek a key makes. The first goes to Core at once, and the ones that follow closely go as one: a
   * seek restarts the sound of every device that plays along.
   */
  seekKey() {
    if (this.#seekKeys !== undefined) this.scrub(true);
    clearTimeout(this.#seekKeys);
    this.#seekKeys = setTimeout(() => {
      this.#seekKeys = undefined;
      this.scrub(false);
    }, SEEK_KEYS_MS);
  }

  /**
   * The time in the steps a screen can show: a pixel of the timeline, at most a quarter second for the clock beside it.
   * Video.js reads this on every frame and renders its slider whenever it changed, 60 times a second for as long as
   * something plays.
   */
  override get currentTime() {
    const time = super.currentTime;
    if (this.paused || this.seeking) return time;
    const pixels = globalThis.innerWidth * globalThis.devicePixelRatio;
    const steps = Math.max(4, Math.ceil(pixels / this.duration) || 0);
    return Math.floor(time * steps) / steps;
  }

  override set currentTime(time: number) {
    super.currentTime = time;
  }

  // Replay or Try again needs only the entry, even before Core names a Playback.
  override async play() {
    const { playbackId, entryId, failed, status } = this.#source;
    if (!playbackId && entryId && (status === "ended" || failed))
      await this.#run({ type: "play", entryId, fromStart: status === "ended" });
    else await super.play();
  }
}
