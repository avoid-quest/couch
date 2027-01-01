import {
  RemoteMediaAdapter,
  type RemoteMediaActions,
  type RemoteMediaClock,
  type RemoteMediaSource,
} from "@avoid.quest/media/video";

import type {
  Action,
  MediaTrack,
  PlaybackClock,
  PlayerState,
} from "../../shared/protocol";
import { coreNow } from "../core-clock";
import type { LocalMedia } from "./buffered";

export type CouchMediaSource = {
  playbackId: string | null;
  entryId: string | null;
  status: PlayerState["status"];
  buffering: boolean;
  failed: boolean;
  clock: PlaybackClock;
  length: number | null;
  seekable: boolean;
  endless: boolean;
  speed: number;
  volume: number;
  muted: boolean;
  deviceId?: string;
  tracks: MediaTrack[];
  loaded: number | null;
  local: LocalMedia | null;
};

type Run = (action: Action) => Promise<boolean>;

const noClock: PlaybackClock = {
  playbackId: null,
  position: 0,
  duration: null,
  at: 0,
  rate: 0,
};
export const onlyVolume = (
  deviceId: string,
  volume: number,
  muted: boolean
): CouchMediaSource => ({
  playbackId: null,
  entryId: null,
  status: "idle",
  buffering: false,
  failed: false,
  clock: noClock,
  length: null,
  seekable: false,
  endless: false,
  speed: 1,
  volume,
  muted,
  deviceId,
  tracks: [],
  loaded: null,
  local: null,
});

const clocks = new WeakMap<PlaybackClock, RemoteMediaClock>();
const remoteClock = (clock: PlaybackClock) => {
  let mapped = clocks.get(clock);
  if (!mapped) clocks.set(clock, (mapped = { ...clock, id: clock.playbackId }));
  return mapped;
};

const remoteSource = (source: CouchMediaSource): RemoteMediaSource => ({
  id: source.playbackId,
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
  subtitles: source.tracks.filter((track) => track.kind === "subtitle"),
  sounds: source.tracks.filter((track) => track.kind === "audio"),
  loaded: source.loaded,
  local: source.local,
});

const volumeTarget = ({ deviceId }: CouchMediaSource) =>
  deviceId ? { deviceId } : {};
const coreActions = (
  source: CouchMediaSource,
  run: Run
): RemoteMediaActions => ({
  play: ({ restart, fromStart }, playbackId) =>
    restart && source.entryId
      ? run({ type: "play", entryId: source.entryId, fromStart })
      : run({ type: "pause", playbackId, paused: false }),
  pause: (playbackId) => run({ type: "pause", playbackId, paused: true }),
  seek: (position, playbackId) => run({ type: "seek", playbackId, position }),
  setRate: (speed, playbackId) => run({ type: "speed", playbackId, speed }),
  holdSpeed: (held, playbackId) => run({ type: "holdSpeed", playbackId, held }),
  setVolume: (volume, isMoving) =>
    run({
      type: "volume",
      volume: Math.round(volume * 100),
      ...volumeTarget(source),
      ...(isMoving && { moving: true }),
    }),
  setMuted: (muted) => run({ type: "mute", muted, ...volumeTarget(source) }),
  selectSound: (index, playbackId) =>
    run({ type: "track", playbackId, kind: "audio", index }),
  selectSubtitle: (index, playbackId) =>
    run({ type: "track", playbackId, kind: "subtitle", index }),
});

export class CouchMedia extends RemoteMediaAdapter {
  #source: CouchMediaSource;
  #run: Run;

  constructor(source: CouchMediaSource, run: Run) {
    super(remoteSource(source), coreActions(source, run), {
      now: coreNow,
      subtitleIdPrefix: "couch-subtitle-",
    });
    this.#source = source;
    this.#run = run;
  }

  sync(source: CouchMediaSource, run: Run) {
    this.#source = source;
    this.#run = run;
    this.update(remoteSource(source), coreActions(source, run));
  }

  override async play() {
    const { playbackId, entryId, failed, status } = this.#source;
    if (!playbackId && entryId && (status === "ended" || failed))
      await this.#run({ type: "play", entryId, fromStart: status === "ended" });
    else await super.play();
  }
}
