import { VideoPlayer } from "@avoid.quest/ui/video";
import { useContext, useLayoutEffect, useState, type ReactNode } from "react";
import type { Action } from "../../shared/protocol";
import { playbackSpeeds } from "../../shared/playback-default";
import { isRadio } from "../../shared/radio";
import { CouchMedia, type CouchMediaSource } from "@/session/couch-media";
import { PlaybackClockContext, type PlaybackClock } from "@/session/playback-clock";
import { localMedia, useBufferedEnd } from "@/session/buffered";
import { livePlayback, playbackControls } from "@/session/playback-controls";
import type { ClientSessionState } from "@/session/session";
import { muted, stalls } from "./PlaybackTransport";

/** Kit's player, which is Video.js's, around Couch's controls: they drive one CouchMedia, which sends every action to Core. */
export function CouchPlayer({
  state,
  run,
  children,
}: {
  state: ClientSessionState | null;
  run: (action: Action) => Promise<boolean>;
  children: ReactNode;
}) {
  const clock = useContext(PlaybackClockContext);
  const loaded = useBufferedEnd(state?.player.playbackId);
  const source = couchMediaSource(state, clock, loaded);
  const [media] = useState(() => new CouchMedia(source, run));
  const local = source.local;
  useLayoutEffect(() => media.follow(local), [media, local]);
  useLayoutEffect(() => media.sync(source, run));
  // Live shows no timeline or Play button (PlaybackTransport), so nothing reads the player's state there. Attached, it
  // reads the time every animation frame while it plays: a frame each, on the thread Live is heard from.
  const isLive = !state || livePlayback(state);
  return (
    <VideoPlayer
      media={isLive ? null : media}
      chapters={state?.player.chapters}
      speeds={playbackSpeeds}
    >
      {children}
    </VideoPlayer>
  );
}

function couchMediaSource(
  state: ClientSessionState | null,
  clock: PlaybackClock,
  loaded: number | null,
): CouchMediaSource {
  const player = state?.player;
  const current = state?.queue.find((entry) => entry.id === state.currentEntryId);
  const playbackId = player?.playbackId ?? null;
  return {
    playbackId,
    entryId: current?.id ?? null,
    status: player?.status ?? "idle",
    buffering: stalls(player),
    failed:
      player?.status === "error" ||
      (player?.status === "loading" && state?.radioRetry?.retryAt != null),
    clock,
    length: current?.duration ?? null,
    seekable: !!player?.seekable && playbackControls(state).seek,
    endless: !!current?.endless || isRadio(current),
    speed: player?.speed || 1,
    volume: player?.volume ?? 0,
    muted: muted(state),
    subtitles: player?.tracks ?? [],
    loaded,
    local: localMedia(playbackId),
  };
}
