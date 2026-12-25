import { watchLiveStatus } from "@avoid.quest/sources";
import { Effect, Stream } from "effect";
import type { RadioProgramme, SessionState } from "../shared/protocol";
import type { RadioProgrammeDetails } from "../shared/radio";
import { runtime } from "./runtime";

// Each independent Playback is followed by itself. The metadata hub still
// shares downloads when several outputs listen to the same station.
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
      signal?: AbortSignal,
    ): Promise<{ programme: RadioProgrammeDetails | null; retryAt: number }>;
  };
}) {
  type Active = {
    playbackId: string;
    stationId: string;
    streamUrl: string;
    controller: AbortController;
  };
  const active = new Map<string, Active>();
  const loaded = new Map<string, { playbackId: string; source: string; streamUrl: string }>();
  let closed = false;
  function stop(key: string) {
    const current = active.get(key);
    active.delete(key);
    current?.controller.abort();
    return current;
  }

  // Programme metadata never interrupts audio playback: kit asks again when a show ends or a read failed.
  function follow({ playbackId, stationId, streamUrl, controller: { signal } }: Active) {
    const read = Effect.tryPromise({
      try: (reading) => metadata.get(stationId, streamUrl, reading),
      catch: () => "unread" as const,
    });
    run.runFork(
      watchLiveStatus(
        Effect.map(read, ({ programme, retryAt }) => ({ programme, expiresAt: retryAt })),
      ).pipe(
        Stream.runForEach((answer) =>
          Effect.sync(() =>
            publish(playbackId, answer?.programme ? { ...answer.programme, playbackId } : null),
          ),
        ),
      ),
      { signal },
    );
  }

  return {
    load(playbackId: string, source: string, streamUrl: string, key = "default") {
      loaded.set(key, { playbackId, source, streamUrl });
    },
    observe(state: SessionState, key = "default") {
      if (closed) return;
      const load = loaded.get(key),
        previous = active.get(key);
      const source = state.queue.find((entry) => entry.id === state.currentEntryId)?.source;
      const candidate =
        source &&
        load?.source === source &&
        load.playbackId === state.player.playbackId &&
        ["playing", "paused"].includes(state.player.status)
          ? station(source)
          : null;
      const id = candidate?.streamUrl === load?.streamUrl ? candidate : null;
      if (
        previous?.playbackId === state.player.playbackId &&
        previous?.stationId === id?.id &&
        previous?.streamUrl === id?.streamUrl
      )
        return;
      const stopped = stop(key);
      if (id && state.player.playbackId) {
        const current: Active = {
          playbackId: state.player.playbackId,
          stationId: id.id,
          streamUrl: id.streamUrl,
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
