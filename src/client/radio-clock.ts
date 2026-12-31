import { useEffect, useState } from "react";
import type { RadioGuide, RadioProgrammeDetails } from "../shared/radio";
import { useDurationClock } from "./components/DurationBar";

/** Progress ticks slowly; metadata changes at each known broadcast/freshness boundary. */
export function useRadioClock(guides: RadioGuide[] = [], programme?: RadioProgrammeDetails | null) {
  const progressNow = useDurationClock(!!programme || guides.length > 0);
  return Math.max(progressNow, useRadioBoundaryClock(guides, programme));
}

/** Changes only at each known broadcast/freshness boundary: enough to tell what's on, not how far it got. */
export function useRadioBoundaryClock(
  guides: RadioGuide[] = [],
  programme?: Pick<RadioProgrammeDetails, "start" | "end" | "expiresAt"> | null,
) {
  const [boundaryNow, tick] = useState(Date.now);
  const now = Date.now();
  let next = Infinity,
    previous = -Infinity;
  const deadline = (at?: number) => {
    if (at === undefined) return;
    if (at > now) next = Math.min(next, at);
    else previous = Math.max(previous, at);
  };
  deadline(programme?.expiresAt);
  deadline(programme?.start);
  deadline(programme?.end);
  for (const guide of guides) {
    deadline(guide.live?.expiresAt);
    for (const show of guide.programmes) {
      deadline(show.start);
      deadline(show.end);
    }
  }
  useEffect(() => {
    // Also after a guide came late or the clock was set back.
    if (previous > boundaryNow || boundaryNow >= next) tick(Math.max(Date.now(), previous));
    if (!Number.isFinite(next)) return;
    // A timer may fire a little before the wall clock reaches it: the boundary has passed all the same.
    const timer = setTimeout(
      () => tick(Math.max(Date.now(), next)),
      Math.max(1, next - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [next, previous]);
  return boundaryNow;
}
