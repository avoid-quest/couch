import { useEffect, useState } from "react";

import type { RadioGuide, RadioProgrammeDetails } from "../shared/radio";
import { useDurationClock } from "./components/DurationBar";

const longestWaitMs = 60_000;

export function useWakeAt(
  next: number,
  now: number,
  setNow: (now: number) => void
) {
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A timer waits for the computer's clock, which can be set to another time meanwhile.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const wait = () => {
      const left = Math.max(1, next - Date.now());
      timer = setTimeout(
        () => {
          const time = Date.now();
          if (time >= next || time < now) setNow(time);
          else wait();
        },
        Math.min(left, longestWaitMs)
      );
    };
    wait();
    return () => clearTimeout(timer);
  }, [next, now, setNow]);
}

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
  useWakeAt(next, now, setNow);
  return now;
}

export function useRadioClock(
  guides: RadioGuide[] = [],
  programme?: RadioProgrammeDetails | null
) {
  const progressNow = useDurationClock(!!programme || guides.length > 0);
  return Math.max(progressNow, useRadioBoundaryClock(guides, programme));
}
