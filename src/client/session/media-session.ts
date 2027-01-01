import { useContext, useEffect, useEffectEvent } from "react";

import { playbackCapabilities } from "@/components/PlaybackTransport";
import { coverAt } from "@/cover";
import { useRadioClock } from "@/radio-clock";

import { fxActive } from "../../shared/fx";
import { liveTitle } from "../../shared/live-input";
import type { Action } from "../../shared/protocol";
import { isRadio, freshRadioProgramme } from "../../shared/radio";
import { deviceId } from "./device-id";
import { useHere } from "./here";
import { couchApp } from "./native-context";
import { holdNowPlaying, type Hold } from "./now-playing";
import { PlaybackClockContext, positionAt } from "./playback-clock";
import { livePlayback } from "./playback-controls";
import { isAndroid } from "./presentation";
import { useSessionGate } from "./session-context";

const actions = [
  "play",
  "pause",
  "stop",
  "nexttrack",
  "seekto",
  "seekbackward",
  "seekforward",
] as const;

export function holdOf(
  now: { ownElement: boolean; playing: boolean; loading: boolean },
  onAndroid = isAndroid()
): Hold | undefined {
  if (now.playing) return now.ownElement && !onAndroid ? null : "playing";
  return onAndroid && now.loading ? undefined : "paused";
}

export function useMediaSession() {
  const { state, connected, run } = useSessionGate();
  const clock = useContext(PlaybackClockContext);
  const player = state?.player;
  const current = state?.queue.find(
    (entry) => entry.id === state.currentEntryId
  );
  const listening = livePlayback(state) && !!state?.controls?.leave;
  const source = listening
    ? state?.liveSources?.find(
        (source) =>
          source.id ===
          state.playbacks?.find((playback) => playback.id === state.playback)
            ?.liveSourceId
      )
    : undefined;
  const playbackId =
    connected &&
    player?.playbackId &&
    (listening ||
      (current && ["playing", "paused", "loading"].includes(player.status)))
      ? player.playbackId
      : null;
  const now = useRadioClock([], state?.radioProgramme);
  const programme =
    state?.radioProgramme?.playbackId === playbackId
      ? freshRadioProgramme(state?.radioProgramme, now)
      : null;
  const stream =
    !!current?.endless &&
    /^(?:web:)?https:\/\/(?:www\.)?twitch\.tv\//.test(current.source) &&
    !player?.nowPlaying;
  const title = listening
    ? source
      ? liveTitle(source)
      : "Couch Live"
    : (programme?.title ??
      player?.nowPlaying?.title ??
      (stream ? current?.description || current?.title : current?.title) ??
      "");
  const station = current?.station?.name;
  const otherStation = station && station !== title ? station : "";
  const artist = listening
    ? (source?.metadata?.description ?? "")
    : (programme?.artist ??
      player?.nowPlaying?.artist ??
      (stream ? current?.title : current?.subtitle) ??
      current?.creator?.title ??
      otherStation);
  const album = listening
    ? ""
    : (programme?.album ??
      (otherStation
        ? otherStation === artist
          ? ""
          : otherStation
        : (current?.collection?.parent?.title ??
          current?.collection?.title ??
          "")));
  const artwork = listening
    ? null
    : (coverAt(
        programme?.artworkUrl ?? current?.thumbnail,
        programme?.images ?? current?.images,
        512
      ) ?? null);
  const live = listening || !!current?.endless || isRadio(current);
  const duration = live
    ? null
    : clock.playbackId === playbackId
      ? (clock.duration ?? current?.duration ?? null)
      : (current?.duration ?? null);
  const {
    playing,
    transportReady,
    pausable,
    seekable,
    nextReady,
    hasNext,
    stoppable,
  } = playbackCapabilities(state, connected);
  const hearsLive = state?.playbacks?.some(
    ({ mode, outputs }) =>
      mode === "live" &&
      outputs?.some((output) => output.deviceId === deviceId() && output.sound)
  );
  const inert =
    playbackId || hearsLive
      ? new Set<MediaSessionAction>(["play", "pause", "stop"])
      : new Set<MediaSessionAction>();
  const allowed = listening
    ? {
        play: false,
        pause: false,
        stop: false,
        nexttrack: false,
        seekto: false,
        seekbackward: false,
        seekforward: false,
      }
    : {
        play: transportReady && pausable,
        pause: transportReady && pausable,
        stop: stoppable,
        nexttrack: nextReady && hasNext,
        seekto: transportReady && seekable,
        seekbackward: transportReady && seekable,
        seekforward: transportReady && seekable,
      };

  const act = useEffectEvent(
    (action: MediaSessionAction, details: MediaSessionActionDetails) => {
      const known = actions.find((own) => own === action);
      if (!playbackId || !known || !allowed[known]) return;
      const seek = (to: number) =>
        ({
          type: "seek",
          playbackId,
          position: Math.max(0, Math.min(duration ?? Infinity, to)),
        }) satisfies Action;
      const command: Action | null =
        action === "play" || action === "pause"
          ? { type: "pause", playbackId, paused: action === "pause" }
          : action === "stop"
            ? { type: "stop", playbackId }
            : action === "nexttrack"
              ? { type: "next", playbackId }
              : action === "seekto" &&
                  details.seekTime !== undefined &&
                  Number.isFinite(details.seekTime)
                ? seek(details.seekTime)
                : action === "seekbackward" || action === "seekforward"
                  ? {
                      type: "seek",
                      playbackId,
                      position:
                        (action === "seekbackward" ? -1 : 1) *
                        (details.seekOffset ?? 10),
                      relative: true,
                    }
                  : null;
      if (command) void run(command);
    }
  );
  const handlers = actions
    .map((action) =>
      allowed[action] ? "acts" : inert.has(action) ? "inert" : "off"
    )
    .join();
  const here =
    listening ||
    !!state?.outputs?.some(
      (output) =>
        output.deviceId === deviceId() &&
        (output.sound || (!!couchApp && output.picture))
    );
  const summary = state?.playbacks?.find(
    (playback) => playback.id === state.playback
  );
  const { throughWebAudio } = useHere(playbackId);
  const own = state?.devices?.find((device) => device.id === deviceId());
  const ownElement =
    !listening &&
    summary?.delivery === "direct" &&
    !state?.compressor?.enabled &&
    !fxActive(state?.fx) &&
    !own?.tone &&
    !throughWebAudio &&
    !!state?.outputs?.some(
      (output) => output.deviceId === deviceId() && output.sound
    );
  const loading = player?.status === "loading";
  const hold =
    playbackId && (here || (couchApp && !couchApp.tvPresentation))
      ? holdOf({ ownElement, playing: listening || playing, loading })
      : null;
  const quiet = own && (!own.volume || own.muted);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The system shows its media keys for this page while something holds them.
  useEffect(() => holdNowPlaying(hold, quiet), [hold, quiet]);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The system's media keys go with the page.
  useEffect(() => () => holdNowPlaying(null, true), []);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The system's media keys reach the page through these handlers.
  useEffect(() => {
    const ways = handlers.split(",");
    for (const [index, action] of actions.entries())
      navigator.mediaSession?.setActionHandler(
        action,
        ways[index] === "acts"
          ? (details) => act(action, details)
          : ways[index] === "inert"
            ? () => undefined
            : null
      );
    return () => {
      for (const action of actions)
        navigator.mediaSession?.setActionHandler(action, null);
    };
  }, [handlers]);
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
  const speed = player?.speed || 1;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The system shows how far it is beside its media keys.
  useEffect(() => {
    if (!navigator.mediaSession) return;
    navigator.mediaSession.playbackState = !playbackId
      ? "none"
      : listening || playing
        ? "playing"
        : "paused";
    if (playbackId && duration && Number.isFinite(duration))
      navigator.mediaSession.setPositionState({
        duration,
        position: Math.min(
          clock.playbackId === playbackId ? positionAt(clock) : 0,
          duration
        ),
        playbackRate: speed,
      });
    else if (playbackId)
      navigator.mediaSession.setPositionState({ duration: 0, position: 0 });
    else navigator.mediaSession.setPositionState();
  }, [playbackId, listening, playing, speed, clock, duration]);
}
