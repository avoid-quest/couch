import { watchLiveStatus } from "@avoid.quest/sources";
import { Effect, Stream } from "effect";

import type { RadioProgramme, SessionState } from "../shared/protocol";
import type { RadioProgrammeDetails } from "../shared/radio";
import { runtime } from "./runtime";

export function createRadioProgramme({
  station,
  publish,
  run = runtime,
  metadata,
}: {
  station: (source: string) => { id: string; streamUrl: string } | null;
  publish: (playbackId: string, programme: RadioProgramme | null) => void;
  run?: Pick<typeof runtime, "runFork">;
  metadata: {
    get(
      stationId: string,
      streamUrl: string,
      signal?: AbortSignal
    ): Promise<{ programme: RadioProgrammeDetails | null; retryAt: number }>;
  };
}) {
  type Loaded = { playbackId: string; source: string; streamUrl: string };
  type Active = {
    playbackId: string;
    stationId: string;
    streamUrl: string;
    controller: AbortController;
  };
  const active = new Map<string, Active>();
  const loaded = new Map<string, Loaded>();
  let closed = false;
  function stop(key: string) {
    const current = active.get(key);
    active.delete(key);
    current?.controller.abort();
    return current;
  }

  function follow({
    playbackId,
    stationId,
    streamUrl,
    controller: { signal },
  }: Active) {
    const read = Effect.tryPromise({
      try: (reading) => metadata.get(stationId, streamUrl, reading),
      catch: () => "unread" as const,
    });
    run.runFork(
      watchLiveStatus(
        Effect.map(read, ({ programme, retryAt }) => ({
          programme,
          expiresAt: retryAt,
        }))
      ).pipe(
        Stream.runForEach((answer) =>
          Effect.sync(() =>
            publish(
              playbackId,
              answer?.programme ? { ...answer.programme, playbackId } : null
            )
          )
        )
      ),
      { signal }
    );
  }

  function heardStation(
    { queue, currentEntryId, player }: SessionState,
    load?: Loaded
  ) {
    const source = queue.find((entry) => entry.id === currentEntryId)?.source;
    if (
      !source ||
      load?.source !== source ||
      load.playbackId !== player.playbackId ||
      !["playing", "paused"].includes(player.status)
    )
      return;
    const candidate = station(source);
    return candidate?.streamUrl === load.streamUrl ? candidate : undefined;
  }

  return {
    load(
      playbackId: string,
      source: string,
      streamUrl: string,
      key = "default"
    ) {
      loaded.set(key, { playbackId, source, streamUrl });
    },
    observe(state: SessionState, key = "default") {
      if (closed) return;
      const previous = active.get(key);
      const { playbackId } = state.player;
      const heard = heardStation(state, loaded.get(key));
      if (
        previous?.playbackId === playbackId &&
        previous?.stationId === heard?.id &&
        previous?.streamUrl === heard?.streamUrl
      )
        return;
      const stopped = stop(key);
      if (heard && playbackId) {
        const current: Active = {
          playbackId,
          stationId: heard.id,
          streamUrl: heard.streamUrl,
          controller: new AbortController(),
        };
        active.set(key, current);
        follow(current);
      }
      if (stopped) publish(stopped.playbackId, null);
    },
    remove(key: string) {
      loaded.delete(key);
      const stopped = stop(key);
      if (stopped) publish(stopped.playbackId, null);
    },
    close() {
      closed = true;
      for (const key of active.keys()) {
        const stopped = stop(key);
        if (stopped) publish(stopped.playbackId, null);
      }
      loaded.clear();
    },
  };
}
