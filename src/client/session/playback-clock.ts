import { positionAt as anchorPositionAt } from "@avoid.quest/media/sync";
import { createContext, useContext, useEffect, useState } from "react";
import type { PlaybackClock } from "../../shared/protocol";
import { coreNow } from "../core-clock";
import { SessionGateContext } from "./gate-context";

export type { PlaybackClock } from "../../shared/protocol";
export const emptyPlaybackClock: PlaybackClock = {
  playbackId: null,
  position: 0,
  duration: null,
  at: 0,
  rate: 0,
};
export const PlaybackClockContext = createContext<PlaybackClock>(emptyPlaybackClock);

/** Where the anchor says the Playback is now on Core's clock, never past its end. */
export const positionAt = (clock: PlaybackClock, now = coreNow()) => anchorPositionAt(clock, now);

// Only chapter boundaries and the 30 s Next up window change while playing at constant speed;
// wall-clock end times stay fixed until a pause, seek, speed change or new anchor, and the
// elapsed/remaining seconds read CouchMedia through Video.js instead of this hook.
const nextUpLeadSeconds = 30;
const maxTimeoutMs = 2_147_483_647;

function nextBoundary(
  position: number,
  rate: number,
  duration: number,
  chapters: readonly { position: number }[] | undefined,
): number | null {
  let next: number | null = null;
  const consider = (target: number) => {
    if (target > position && (next === null || target < next)) next = target;
  };
  if (chapters) {
    for (const chapter of chapters) consider(chapter.position);
  }
  if (duration > 0) {
    consider(duration - nextUpLeadSeconds * rate);
    consider(duration);
  }
  return next;
}

/**
 * The Playback's position, moved on from Core's last anchor: at chapter/Next-up boundaries inside
 * SessionGate (or once a second outside it), or every frame for a `smooth` slider. Only the
 * component that asks re-renders.
 */
export function usePlaybackClock(smooth = false) {
  const clock = useContext(PlaybackClockContext);
  const gate = useContext(SessionGateContext);
  const [count, tick] = useState(0);
  const chapters = gate?.state?.player.chapters;
  const current = gate?.state?.queue.find((entry) => entry.id === gate.state?.currentEntryId);
  const duration = clock.duration || current?.duration || 0;
  const hasGate = !!gate;
  useEffect(() => {
    if (!clock.rate) return;
    if (smooth) {
      let frame = requestAnimationFrame(function next() {
        tick((n) => n + 1);
        frame = requestAnimationFrame(next);
      });
      return () => cancelAnimationFrame(frame);
    }
    if (!hasGate) {
      const timer = setInterval(() => tick((n) => n + 1), 1000 / clock.rate);
      return () => clearInterval(timer);
    }
    const nowPosition = positionAt(clock);
    const target = nextBoundary(nowPosition, clock.rate, duration, chapters);
    if (target === null) return;
    const delay = Math.min(
      maxTimeoutMs,
      Math.max(16, Math.ceil(((target - nowPosition) / clock.rate) * 1000) + 25),
    );
    const timer = setTimeout(() => tick((n) => n + 1), delay);
    return () => clearTimeout(timer);
  }, [clock, smooth, hasGate, duration, chapters, count]);
  return { playbackId: clock.playbackId, duration: clock.duration, position: positionAt(clock) };
}
