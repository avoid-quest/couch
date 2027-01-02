import { useContext, useEffect, useEffectEvent } from "react";

import { playbackCapabilities } from "@/components/PlaybackTransport";
import { coverAt } from "@/cover";
import { useRadioClock } from "@/radio-clock";
import { isEndless } from "@/sections/now/player-presentation";

import { fxActive } from "../../shared/fx";
import { liveTitle, type LiveSource } from "../../shared/live-input";
import type {
  Action,
  PlaybackClock,
  PlaybackSummary,
  QueueEntry,
} from "../../shared/protocol";
import {
  freshRadioProgramme,
  type RadioProgrammeDetails,
} from "../../shared/radio";
import { deviceId } from "./device-id";
import { useHere } from "./here";
import { couchApp } from "./native-context";
import { holdNowPlaying, type Hold } from "./now-playing";
import { PlaybackClockContext, positionAt } from "./playback-clock";
import { livePlayback } from "./playback-controls";
import { isAndroid } from "./presentation";
import type { ClientSessionState } from "./session";
import { useSessionGate } from "./session-context";

type State = ClientSessionState | null;
type NowPlaying = ClientSessionState["player"]["nowPlaying"];
const keys = [
  "play",
  "pause",
  "stop",
  "nexttrack",
  "seekto",
  "seekbackward",
  "seekforward",
] as const;
type Key = (typeof keys)[number];
const answered = new Set<Key>(["play", "pause", "stop"]);

const shownStates = ["playing", "paused", "loading"];
function nowOf(state: State, connected: boolean) {
  const current = state?.queue.find(
    (entry) => entry.id === state.currentEntryId
  );
  const isListening = livePlayback(state) && !!state?.controls?.leave;
  const isShown =
    isListening ||
    (!!current && shownStates.includes(state?.player.status ?? ""));
  return {
    state,
    connected,
    current,
    playback: state?.playbacks?.find((item) => item.id === state.playback),
    isListening,
    isPlaying: isListening || playbackCapabilities(state, connected).playing,
    playbackId: (connected && isShown && state?.player.playbackId) || null,
  };
}
type Now = ReturnType<typeof nowOf>;

const liveWords = (source: LiveSource | undefined) => ({
  title: source ? liveTitle(source) : "Couch Live",
  artist: source?.metadata?.description ?? "",
  album: "",
});

const twitch = /^(?:web:)?https:\/\/(?:www\.)?twitch\.tv\//u;
function playingWords(entry: QueueEntry, nowPlaying: NowPlaying) {
  if (!nowPlaying && entry.endless && twitch.test(entry.source))
    return { title: entry.description || entry.title, artist: entry.title };
  return {
    title: nowPlaying?.title ?? entry.title,
    artist: nowPlaying?.artist ?? entry.subtitle ?? entry.creator?.title,
  };
}

function entryWords(
  entry: QueueEntry,
  nowPlaying: NowPlaying,
  programme: RadioProgrammeDetails | null
) {
  const playing = playingWords(entry, nowPlaying);
  const title = programme?.title ?? playing.title;
  const station = entry.station?.name ?? "";
  const otherStation = station === title ? "" : station;
  const artist = programme?.artist ?? playing.artist ?? otherStation;
  const { collection } = entry;
  const album = otherStation
    ? otherStation === artist
      ? ""
      : otherStation
    : (collection?.parent?.title ?? collection?.title ?? "");
  return { title, artist, album: programme?.album ?? album };
}

function useSystemWords(now: Now) {
  const { state, current, playback, isListening, playbackId } = now;
  const time = useRadioClock([], state?.radioProgramme);
  const programme =
    state?.radioProgramme?.playbackId === playbackId
      ? freshRadioProgramme(state?.radioProgramme, time)
      : null;
  const words = isListening
    ? liveWords(
        state?.liveSources?.find((item) => item.id === playback?.liveSourceId)
      )
    : current && entryWords(current, state?.player.nowPlaying, programme);
  const { title, artist, album } = words ?? {};
  const artwork = isListening
    ? undefined
    : coverAt(
        programme?.artworkUrl ?? current?.thumbnail,
        programme?.images ?? current?.images,
        512
      );
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The system shows what plays beside its media keys.
  useEffect(() => {
    if (!navigator.mediaSession) return;
    navigator.mediaSession.metadata = playbackId
      ? new MediaMetadata({
          title,
          artist,
          album,
          artwork: artwork ? [{ src: artwork }] : [],
        })
      : null;
  }, [playbackId, title, artist, album, artwork]);
}

function actingKeys(state: State, connected: boolean) {
  const now = playbackCapabilities(state, connected);
  const pauses = now.transportReady && now.pausable,
    seeks = now.transportReady && now.seekable;
  const acts: Record<Key, boolean> = {
    play: pauses,
    pause: pauses,
    stop: now.stoppable,
    nexttrack: now.nextReady && now.hasNext,
    seekto: seeks,
    seekbackward: seeks,
    seekforward: seeks,
  };
  return keys.filter((key) => acts[key]);
}

function commandOf(
  key: Key,
  { seekTime, seekOffset }: MediaSessionActionDetails,
  { playbackId, duration }: { playbackId: string; duration: number | null }
): Action | null {
  switch (key) {
    case "play":
    case "pause":
      return { type: "pause", playbackId, paused: key === "pause" };
    case "stop":
      return { type: "stop", playbackId };
    case "nexttrack":
      return { type: "next", playbackId };
    case "seekto":
      return seekTime !== undefined && Number.isFinite(seekTime)
        ? {
            type: "seek",
            playbackId,
            position: Math.max(0, Math.min(duration ?? Infinity, seekTime)),
          }
        : null;
    case "seekbackward":
    case "seekforward":
      return {
        type: "seek",
        playbackId,
        position: (key === "seekbackward" ? -1 : 1) * (seekOffset ?? 10),
        relative: true,
      };
  }
}

const hearsLive = (state: State) =>
  !!state?.playbacks?.some(
    ({ mode, outputs }) =>
      mode === "live" &&
      outputs.some((output) => output.deviceId === deviceId() && output.sound)
  );

function useSystemKeys(
  { state, connected, isListening, playbackId }: Now,
  duration: number | null,
  run: (command: Action) => unknown
) {
  const acting = new Set(isListening ? [] : actingKeys(state, connected));
  const isHeld = !!playbackId || hearsLive(state);
  const act = useEffectEvent((key: Key, details: MediaSessionActionDetails) => {
    if (!playbackId || !acting.has(key)) return;
    const command = commandOf(key, details, { playbackId, duration });
    if (command) void run(command);
  });
  const handlers = keys
    .map((key) =>
      acting.has(key) ? "acts" : isHeld && answered.has(key) ? "inert" : "off"
    )
    .join();
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The system's media keys reach the page through these handlers.
  useEffect(() => {
    const ways = handlers.split(",");
    for (const [index, key] of keys.entries())
      navigator.mediaSession?.setActionHandler(
        key,
        ways[index] === "acts"
          ? (details) => act(key, details)
          : ways[index] === "inert"
            ? () => undefined
            : null
      );
    return () => {
      for (const key of keys)
        navigator.mediaSession?.setActionHandler(key, null);
    };
  }, [handlers]);
}

const playsUnchanged = (state: State, playback: PlaybackSummary | undefined) =>
  playback?.delivery === "direct" &&
  !state?.compressor?.enabled &&
  !fxActive(state?.fx) &&
  !state?.devices?.find((device) => device.id === deviceId())?.tone;

export function holdOf(
  now: { ownElement: boolean; playing: boolean; loading: boolean },
  onAndroid = isAndroid()
): Hold | undefined {
  if (now.playing) return now.ownElement && !onAndroid ? null : "playing";
  return onAndroid && now.loading ? undefined : "paused";
}

function useSystemHold(now: Now) {
  const { state, playback, isListening, isPlaying, playbackId } = now;
  const output = state?.outputs?.find((item) => item.deviceId === deviceId());
  const isHeard = !!output?.sound;
  const isHere = isListening || isHeard || (!!couchApp && !!output?.picture);
  const { throughWebAudio } = useHere(playbackId);
  const ownElement =
    !isListening &&
    isHeard &&
    !throughWebAudio &&
    playsUnchanged(state, playback);
  const hold =
    playbackId && (isHere || (couchApp && !couchApp.tvPresentation))
      ? holdOf({
          ownElement,
          playing: isPlaying,
          loading: state?.player.status === "loading",
        })
      : null;
  const own = state?.devices?.find((device) => device.id === deviceId());
  const quiet = own && (!own.volume || own.muted);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The system shows its media keys for this page while something holds them.
  useEffect(() => holdNowPlaying(hold, quiet), [hold, quiet]);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The system's media keys go with the page.
  useEffect(() => () => holdNowPlaying(null, true), []);
}

function useSystemPosition(
  now: Now,
  duration: number | null,
  clock: PlaybackClock
) {
  const { state, isPlaying, playbackId } = now;
  const speed = state?.player.speed || 1;
  const isTimed = clock.playbackId === playbackId;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The system shows how far it is beside its media keys.
  useEffect(() => {
    if (!navigator.mediaSession) return;
    navigator.mediaSession.playbackState = !playbackId
      ? "none"
      : isPlaying
        ? "playing"
        : "paused";
    if (playbackId && duration && Number.isFinite(duration))
      navigator.mediaSession.setPositionState({
        duration,
        position: Math.min(isTimed ? positionAt(clock) : 0, duration),
        playbackRate: speed,
      });
    else if (playbackId)
      navigator.mediaSession.setPositionState({ duration: 0, position: 0 });
    else navigator.mediaSession.setPositionState();
  }, [playbackId, isPlaying, speed, clock, isTimed, duration]);
}

function durationOf(
  { current, isListening, playbackId }: Now,
  clock: PlaybackClock
): number | null {
  if (isListening || isEndless(current)) return null;
  const heard = clock.playbackId === playbackId ? clock.duration : null;
  return heard ?? current?.duration ?? null;
}

export function useMediaSession() {
  const { state, connected, run } = useSessionGate();
  const clock = useContext(PlaybackClockContext);
  const now = nowOf(state, connected);
  const duration = durationOf(now, clock);
  useSystemHold(now);
  useSystemKeys(now, duration, run);
  useSystemWords(now);
  useSystemPosition(now, duration, clock);
}
