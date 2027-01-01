import { useEffect, useState } from "react";

import type { RadioGuide, RadioProgrammeDetails } from "../shared/radio";
import { useDurationClock } from "./components/DurationBar";

export function useRadioBoundaryClock(
  guides: RadioGuide[] = [],
  programme?: Pick<RadioProgrammeDetails, "start" | "end" | "expiresAt"> | null
) {
  const [now, setNow] = useState(() => Date.now());
  let next = Infinity;
  const turn = (at?: number) => {
    if (at !== undefined && at > now) next = Math.min(next, at);
  };
  turn(programme?.expiresAt);
  turn(programme?.start);
  turn(programme?.end);
  for (const { live, programmes } of guides) {
    turn(live?.expiresAt);
    for (const { start, end } of programmes) {
      turn(start);
      turn(end);
    }
  }
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A timer waits for the next show to start or end.
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(
      () => setNow(Math.max(Date.now(), next)),
      Math.max(0, next - Date.now())
    );
    return () => clearTimeout(timer);
  }, [next]);
  return now;
}

export function useRadioClock(
  guides: RadioGuide[] = [],
  programme?: RadioProgrammeDetails | null
) {
  const progressNow = useDurationClock(!!programme || guides.length > 0);
  return Math.max(progressNow, useRadioBoundaryClock(guides, programme));
}
