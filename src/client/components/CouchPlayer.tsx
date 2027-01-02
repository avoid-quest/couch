import { VideoPlayer } from "@avoid.quest/ui/video";
import { Predicate } from "effect";
import { useContext, useLayoutEffect, type ReactNode } from "react";

import { useOnce } from "@/once";
import { isEndless } from "@/sections/now/player-presentation";
import { localMedia, useBufferedEnd } from "@/session/buffered";
import {
  CouchMedia,
  onlyVolume,
  type CouchMediaSource,
} from "@/session/couch-media";
import { deviceId } from "@/session/device-id";
import {
  PlaybackClockContext,
  type PlaybackClock,
} from "@/session/playback-clock";
import { livePlayback, playbackControls } from "@/session/playback-controls";
import type { ClientSessionState } from "@/session/session";

import { playbackSpeeds } from "../../shared/playback-default";
import type { Action } from "../../shared/protocol";
import { muted, stalls } from "./PlaybackTransport";

// oxlint-disable-next-line complexity -- A plain list: each line is one thing that Video.js asks of a player.
function couchMediaSource(
  state: ClientSessionState | null,
  clock: PlaybackClock,
  loaded: number | null
): CouchMediaSource {
  const player = state?.player;
  if (livePlayback(state)) {
    const own = state?.devices?.find((device) => device.id === deviceId());
    return onlyVolume(
      deviceId(),
      own?.volume ?? player?.volume ?? 0,
      own?.muted ?? false
    );
  }
  const current = state?.queue.find(
    (entry) => entry.id === state.currentEntryId
  );
  const playbackId = player?.playbackId ?? null;
  return {
    playbackId,
    entryId: current?.id ?? null,
    status: player?.status ?? "idle",
    buffering: stalls(player),
    failed:
      player?.status === "error" ||
      (player?.status === "loading" &&
        Predicate.isNotNullish(state?.radioRetry?.retryAt)),
    clock,
    length: current?.duration ?? null,
    seekable: !!player?.seekable && playbackControls(state).seek,
    endless: isEndless(current),
    speed: player?.speed || 1,
    volume: player?.volume ?? 0,
    muted: muted(state),
    tracks: player?.tracks ?? [],
    loaded,
    local: localMedia(playbackId),
  };
}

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
  const media = useOnce(() => new CouchMedia(source, run));
  const local = source.local;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Video.js follows the picture that plays on this page.
  useLayoutEffect(() => media.follow(local), [media, local]);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Video.js shows what Core says.
  useLayoutEffect(() => media.sync(source, run));
  return (
    <VideoPlayer
      media={state && media}
      chapters={state?.player.chapters}
      speeds={playbackSpeeds}
    >
      {children}
    </VideoPlayer>
  );
}
