import { formatMediaDuration } from "@avoid.quest/ui";
import { Predicate } from "effect";

import { usePlaybackClock } from "@/session/playback-clock";
import type { ClientSessionState } from "@/session/session";
import { formatEndTime, knownLength } from "@/time-format";

import type { QueueEntry } from "../../../shared/protocol";
import { queueCursorIndex } from "../../../shared/queue";

function endOf(entries: readonly QueueEntry[], startsIn: number | null) {
  let ends = startsIn;
  for (const entry of entries) {
    const length = knownLength(entry);
    if (ends === null || length === null) return null;
    ends += length;
  }
  return ends;
}

export function board(entries: readonly QueueEntry[], startsIn: number | null) {
  let starts = startsIn;
  const plan: { entry: QueueEntry; time?: string; length: string | null }[] =
    [];
  for (const entry of entries) {
    const length = knownLength(entry);
    plan.push({
      entry,
      time: Predicate.isNullish(starts) ? undefined : formatEndTime(starts),
      length: Predicate.isNullish(length) ? null : formatMediaDuration(length),
    });
    starts =
      Predicate.isNullish(starts) || Predicate.isNullish(length)
        ? null
        : starts + length;
  }
  return plan;
}

function lengthOf(current: QueueEntry | null, played: number | null) {
  if (!current) return 0;
  return current.endless ? null : (played ?? knownLength(current));
}

export function useQueuePlan(state: ClientSessionState | null) {
  const clock = usePlaybackClock();
  const queue = state?.queue ?? [];
  const currentId = state?.currentEntryId;
  const cursorIndex = state ? queueCursorIndex(state) : -1;
  const current = queue.find((entry) => entry.id === currentId) ?? null;
  const length = lengthOf(current, clock.duration);
  const upNext = queue.slice(cursorIndex + 1);
  const startsIn = Predicate.isNullish(length)
    ? null
    : Math.max(0, length - (clock.position ?? 0)) / (state?.player.speed || 1);
  return {
    queue,
    cursorIndex,
    current,
    length,
    previous: queue
      .slice(0, cursorIndex + 1)
      .filter((entry) => entry.id !== currentId),
    upNext,
    startsIn,
    doneIn: endOf(upNext, startsIn),
  };
}
export type Plan = ReturnType<typeof useQueuePlan>;
